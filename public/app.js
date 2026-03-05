// Screen Mirror - Remote Desktop Application
// Client-side JavaScript with Unique Device ID System

class ScreenMirror {
    constructor() {
        this.socket = null;
        this.canvas = null;
        this.ctx = null;
        this.deferredPrompt = null;

        // Register Service Worker for PWA
        if ('serviceWorker' in navigator) {
            window.addEventListener('load', () => {
                navigator.serviceWorker.register('/sw.js').then(reg => {
                    console.log('SW Registered');
                }).catch(err => {
                    console.log('SW Reg Failed:', err);
                });
            });
        }

        // Handle PWA Install prompt
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            this.deferredPrompt = e;
            this.showInstallPromo();
        });

        // Device identification
        this.deviceId = localStorage.getItem('myDeviceId') || null;
        this.deviceName = localStorage.getItem('myDeviceName') || `Browser-${navigator.platform.substring(0, 10)}`;
        this.serverDeviceId = null;
        this.trustedDevices = [];
        try { this.trustedDevices = JSON.parse(localStorage.getItem('trustedDevices')) || []; } catch (e) { }

        // Screen sharing state
        this.isSharing = false;
        this.isViewing = false;
        this.viewingDeviceId = null;

        // Screen capture
        this.screenStream = null;
        this.videoElement = null;

        // Settings
        this.quality = 'medium';
        this.frameCount = 0;
        this.lastFpsUpdate = Date.now();
        this.fps = 0;

        // Remote control
        this.remoteControlActive = false;
        this.controlPending = false;
        this.pendingRequestSocketId = null;

        // Data
        this.devices = new Map();
        this.chatMessages = [];
        this.isConnected = false;
        this.remoteCursors = new Map(); // socketId -> element
        this.remoteVideoStream = null;

        // WebRTC
        this.peerConnections = new Map(); // socketId -> peerConnection
        this.iceServers = {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        };

        // Dedicated capture canvas for sharing (so it doesn't conflict with viewing)
        this.captureCanvas = document.createElement('canvas');
        this.captureCtx = this.captureCanvas.getContext('2d', { willReadFrequently: true });

        // Password handling
        this.connectTargetId = null;

        this.init();
    }

    init() {
        this.setupCanvas();
        this.connectSocket();
        this.bindEvents();
        this.checkURLParams();
    }

    checkURLParams() {
        const urlParams = new URLSearchParams(window.location.search);
        const connectId = urlParams.get('connect');
        if (connectId) {
            const input = document.getElementById('connect-device-id');
            if (input) {
                input.value = connectId;
                // Auto-connect after a short delay to ensure socket is ready
                setTimeout(() => this.connectToDevice(connectId), 1000);
            }
        }
    }

    setupCanvas() {
        this.canvas = document.getElementById('screen-canvas');
        this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }

    connectSocket() {
        this.socket = io({
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionAttempts: 10
        });

        this.socket.on('connect', () => {
            console.log('Connected to Screen Mirror server');
            this.isConnected = true;
            this.updateConnectionStatus(true);
            this.showToast('success', 'Connected', 'Successfully connected to server');

            // Get server device ID
            this.socket.emit('getServerId');
        });

        this.socket.on('disconnect', () => {
            console.log('Disconnected from server');
            this.isConnected = false;
            this.updateConnectionStatus(false);
            this.showToast('warning', 'Disconnected', 'Lost connection to server');
        });

        // Get server's device ID
        this.socket.on('serverId', (data) => {
            this.serverDeviceId = data.deviceId;

            // Register this browser as a device
            this.registerDevice();
        });

        // Device registration confirmation
        this.socket.on('registered', (data) => {
            if (data.success) {
                this.deviceId = data.deviceId;
                localStorage.setItem('myDeviceId', this.deviceId);
                localStorage.setItem('myDeviceName', this.deviceName);
                document.getElementById('my-device-id').innerHTML =
                    `<span class="id-value">${this.deviceId}</span>`;

                // Update share link
                const shareUrl = `${window.location.origin}/?connect=${this.deviceId}`;
                const shareUrlElem = document.getElementById('share-url');
                if (shareUrlElem) {
                    shareUrlElem.textContent = shareUrl;
                }

                console.log('Device registered with ID:', this.deviceId);
                // Request device list
                this.socket.emit('getDevices');
            }
        });

        // Device list update
        this.socket.on('deviceList', (devices) => {
            this.updateDeviceList(devices);

            // Auto-reconnect if we are monitoring a device that just came back and is sharing
            if (this.viewingDeviceId && this.isViewing) {
                const target = devices.find(d => d.id === this.viewingDeviceId);
                if (target && target.isSharing && !this.isUsingWebRTC && !this.remoteVideoStream) {
                    this.showToast('info', 'Reconnecting', 'Host is back. Reconnecting...');
                    this.connectToDevice(this.viewingDeviceId);
                }
            }
        });

        // Screen started event
        this.socket.on('deviceScreenStarted', (data) => {
            if (this.viewingDeviceId === data.deviceId) {
                this.showToast('info', 'Reconnecting', 'Host started sharing. Reconnecting...');
                this.connectToDevice(this.viewingDeviceId);
            } else {
                this.showToast('info', 'Screen Live', `${data.deviceName} is now sharing their screen`);
            }
        });

        // Screen stopped event
        this.socket.on('deviceScreenStopped', (data) => {
            if (this.viewingDeviceId === data.deviceId) {
                this.showToast('warning', 'Screen Stopped', 'Host stopped sharing. Waiting for reconnect...');
                this.handleHostDisconnected();
            } else {
                this.showToast('info', 'Screen Stopped', 'The screen sharing has ended');
            }
        });

        // Device disconnected
        this.socket.on('deviceDisconnected', (data) => {
            if (this.viewingDeviceId === data.deviceId) {
                this.showToast('warning', 'Host Offline', 'Host device offline. Waiting to auto-reconnect...');
                this.handleHostDisconnected();
            }
        });

        // Receive screen frame (Fallback/Debug)
        this.socket.on('screenFrame', (data) => {
            if (data.deviceId === this.viewingDeviceId && !this.isUsingWebRTC) {
                this.displayFrame(data.frame);
            }
        });

        // WebRTC Signaling Handlers
        this.socket.on('webrtc-offer', async (data) => {
            await this.handleWebRTCOffer(data);
        });

        this.socket.on('webrtc-answer', async (data) => {
            await this.handleWebRTCAnswer(data);
        });

        this.socket.on('webrtc-ice-candidate', async (data) => {
            await this.handleWebRTCICECandidate(data);
        });

        // Connection request sent
        this.socket.on('connectionRequestSent', (data) => {
            this.showToast('info', 'Request Sent', `Connection request sent to ${data.targetDeviceId}`);
        });

        // View request received
        this.socket.on('viewRequest', (data) => {
            this.pendingRequestSocketId = data.from;
            this.pendingRequestDeviceId = data.deviceId;

            if (data.deviceId && this.trustedDevices.includes(data.deviceId)) {
                this.socket.emit('acceptView', {
                    requesterSocketId: data.from,
                    targetDeviceId: this.deviceId
                });
                this.showToast('success', 'Auto-Accepted', `Trusted device ${data.deviceName || data.deviceId} connected`);
                return;
            }
            this.showViewRequestModal(data.from);
        });

        // View accepted
        this.socket.on('viewAccepted', async (data) => {
            this.viewingDeviceId = data.deviceId;
            this.startViewing();
            this.showToast('success', 'Connected', `Now viewing ${data.deviceId}`);

            // Start WebRTC negotiation
            const pc = this.createPeerConnection(data.from || this.pendingRequestSocketId);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            this.socket.emit('webrtc-offer', { to: data.from || this.pendingRequestSocketId, offer: offer });
        });

        // View rejected
        this.socket.on('viewRejected', (data) => {
            this.showToast('error', 'Rejected', 'Connection request was rejected');
        });

        // Control request received
        this.socket.on('controlRequest', (data) => {
            this.pendingRequestSocketId = data.from;
            this.showControlRequestModal(data.from);
        });

        // Control granted
        this.socket.on('controlGranted', (data) => {
            this.remoteControlActive = true;
            document.getElementById('remote-control-overlay').classList.add('active');
            this.showToast('success', 'Control Granted', 'You now have remote control');
        });

        // Control rejected
        this.socket.on('controlRejected', (data) => {
            this.showToast('error', 'Control Denied', 'Remote control request was rejected');
        });

        // Control released
        this.socket.on('controlReleased', () => {
            this.remoteControlActive = false;
            document.getElementById('remote-control-overlay').classList.remove('active');
            this.showToast('info', 'Control Released', 'Remote control has been released');
        });

        // Chat messages
        this.socket.on('chatMessage', (data) => {
            this.addChatMessage(data);
        });

        // File Transfer
        this.socket.on('fileTransfer', (data) => {
            this.handleIncomingFile(data);
        });

        // Mouse Move Host Feedback
        this.socket.on('remoteMouseMove', (data) => {
            this.handleRemoteMouseMove(data);
        });

        // Mouse Click Host Feedback
        this.socket.on('remoteMouseClick', (data) => {
            this.handleRemoteMouseClick(data);
        });

        // Error
        this.socket.on('error', (data) => {
            this.showToast('error', 'Error', data.message);
        });
    }

    registerDevice() {
        // Generate a friendly device name
        this.deviceName = 'Browser-' + navigator.platform.substring(0, 10);

        this.socket.emit('register', {
            deviceId: this.deviceId,
            deviceName: this.deviceName,
            screenWidth: window.screen.width,
            screenHeight: window.screen.height
        });
    }

    updateDeviceList(devices) {
        // Update internal map
        this.devices.clear();
        devices.forEach(d => {
            // Normalize hasPassword flag
            d.hasPassword = !!d.hasPassword || !!d.password;
            this.devices.set(d.id, d);
        });

        const deviceList = document.getElementById('device-list');
        document.getElementById('device-count').textContent = devices.length;

        // Filter out self
        const otherDevices = devices.filter(d => d.id !== this.deviceId);

        if (otherDevices.length === 0) {
            deviceList.innerHTML = `
                <div class="no-devices">
                    <i class="fas fa-satellite-dish"></i>
                    <span>No other devices found</span>
                    <span class="hint">Share your Device ID with others</span>
                </div>
            `;
            return;
        }

        deviceList.innerHTML = otherDevices.map(device => `
            <div class="device-item ${device.isSharing ? 'sharing' : ''}" data-id="${device.id}">
                <div class="device-icon">
                    <i class="fas fa-desktop"></i>
                    ${device.isSharing ? '<span class="live-dot"></span>' : ''}
                </div>
                <div class="device-info">
                    <span class="device-name">
                        ${device.name}
                        ${device.hasPassword ? '<i class="fas fa-lock" style="font-size: 10px; margin-left: 5px; opacity: 0.6;"></i>' : ''}
                    </span>
                    <span class="device-id">${device.id}</span>
                </div>
                <div class="device-actions">
                    ${device.isSharing ? `
                        <button class="view-btn" onclick="app.connectToDevice('${device.id}')" title="View Screen">
                            <i class="fas fa-eye"></i>
                        </button>
                    ` : ''}
                </div>
            </div>
        `).join('');
    }

    updateConnectionStatus(connected) {
        const statusIndicator = document.querySelector('.status-indicator');
        const connectionText = document.getElementById('connection-text');

        if (connected) {
            statusIndicator.classList.add('online');
            connectionText.textContent = 'Connected';
        } else {
            statusIndicator.classList.remove('online');
            connectionText.textContent = 'Disconnected';
        }
    }

    bindEvents() {
        // Copy ID button
        document.getElementById('copy-id-btn').addEventListener('click', () => {
            const idText = document.querySelector('.id-value');
            if (idText) {
                navigator.clipboard.writeText(idText.textContent);
                this.showToast('success', 'Copied', 'Device ID copied to clipboard');
            }
        });

        // Copy Share Link
        const copyLinkBtn = document.getElementById('copy-link-btn');
        if (copyLinkBtn) {
            copyLinkBtn.addEventListener('click', () => {
                const url = document.getElementById('share-url').textContent;
                if (url && url !== 'Generating...') {
                    navigator.clipboard.writeText(url);
                    this.showToast('success', 'Link Copied', 'Share link copied to clipboard');
                }
            });
        }

        // Mobile menu toggle
        const menuToggle = document.getElementById('menu-toggle');
        if (menuToggle) {
            menuToggle.addEventListener('click', () => {
                document.querySelector('.sidebar').classList.toggle('active');
            });
        }

        // Close sidebar when clicking outside on mobile
        document.addEventListener('click', (e) => {
            const sidebar = document.querySelector('.sidebar');
            const toggle = document.getElementById('menu-toggle');
            if (window.innerWidth <= 768 &&
                !sidebar.contains(e.target) &&
                toggle && !toggle.contains(e.target)) {
                sidebar.classList.remove('active');
            }
        });

        // Connect button
        document.getElementById('connect-btn').addEventListener('click', () => {
            let rawValue = document.getElementById('connect-device-id').value.trim();
            let deviceId = this.extractIdFromUrl(rawValue);

            if (deviceId) {
                this.connectToDevice(deviceId);
            }
        });

        // Enter key for device ID
        document.getElementById('connect-device-id').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                let rawValue = e.target.value.trim();
                let deviceId = this.extractIdFromUrl(rawValue);

                if (deviceId) {
                    this.connectToDevice(deviceId);
                }
            }
        });

        // Share screen button
        document.getElementById('share-screen-btn').addEventListener('click', () => {
            this.startScreenShare();
        });

        // Stop share button
        document.getElementById('stop-share-btn').addEventListener('click', () => {
            this.stopScreenShare();
            document.getElementById('password-setup').style.display = 'block';
        });

        // Fullscreen button
        document.getElementById('fullscreen-btn').addEventListener('click', () => {
            this.toggleFullscreen();
        });

        // Chat button
        document.getElementById('chat-btn').addEventListener('click', () => {
            this.toggleChat();
        });

        // Close chat
        document.getElementById('close-chat').addEventListener('click', () => {
            this.toggleChat();
        });

        // Send chat
        document.getElementById('send-chat').addEventListener('click', () => {
            this.sendChatMessage();
        });

        document.getElementById('chat-input').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                this.sendChatMessage();
            }
        });

        // Keyboard panel
        document.getElementById('tool-keyboard').addEventListener('click', () => {
            this.toggleKeyboard();
        });

        document.getElementById('close-keyboard').addEventListener('click', () => {
            this.toggleKeyboard();
        });

        document.getElementById('keyboard-input').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                const text = e.target.value;
                if (text && this.viewingDeviceId) {
                    this.socket.emit('keyPress', { to: this.viewingDeviceId, text: text });
                    e.target.value = '';
                }
            }
        });

        // Quality selector
        document.getElementById('quality-select').addEventListener('change', (e) => {
            this.quality = e.target.value;
            if (this.isSharing) {
                this.stopScreenShare();
                this.startScreenShare();
            }
        });

        // Screenshot button
        document.getElementById('tool-screenshot').addEventListener('click', () => {
            this.takeScreenshot();
        });

        // Record button
        document.getElementById('tool-record').addEventListener('click', () => {
            this.toggleRecording();
        });

        // File transfer
        document.getElementById('tool-file-transfer').addEventListener('click', () => {
            if (!this.viewingDeviceId && !this.isSharing) {
                this.showToast('warning', 'File Transfer', 'Connect to a device or share your screen first!');
                return;
            }
            document.getElementById('file-input').click();
        });

        document.getElementById('file-input').addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                this.sendFile(file);
            }
            e.target.value = '';
        });

        // Reload button
        document.getElementById('tool-reload').addEventListener('click', () => {
            location.reload();
        });

        // Disconnect button
        document.getElementById('tool-disconnect').addEventListener('click', () => {
            this.disconnect();
        });

        // Disconnect view button
        document.getElementById('disconnect-view-btn').addEventListener('click', () => {
            this.stopViewing();
        });

        // Request control button
        document.getElementById('request-control-btn').addEventListener('click', () => {
            if (this.viewingDeviceId) {
                this.socket.emit('requestControl', this.viewingDeviceId);
                this.showToast('info', 'Request Sent', 'Control request sent');
            }
        });

        // Release control button
        document.getElementById('release-control-btn').addEventListener('click', () => {
            this.remoteControlActive = false;
            document.getElementById('remote-control-overlay').classList.remove('active');
        });

        // Scroll buttons
        document.getElementById('tool-scroll-up').addEventListener('click', () => {
            if (this.viewingDeviceId && this.remoteControlActive) {
                this.socket.emit('mouseWheel', { to: this.viewingDeviceId, deltaY: -100 });
            }
        });

        document.getElementById('tool-scroll-down').addEventListener('click', () => {
            if (this.viewingDeviceId && this.remoteControlActive) {
                this.socket.emit('mouseWheel', { to: this.viewingDeviceId, deltaY: 100 });
            }
        });

        // Mouse control on canvas
        this.canvas.addEventListener('mousemove', (e) => {
            if (this.remoteControlActive && this.viewingDeviceId) {
                const coords = this.getNormalizedCoordinates(e);
                this.socket.emit('mouseMove', { to: this.viewingDeviceId, x: coords.x, y: coords.y });
            }
        });

        this.canvas.addEventListener('click', (e) => {
            if (this.remoteControlActive && this.viewingDeviceId) {
                const coords = this.getNormalizedCoordinates(e);
                this.socket.emit('mouseClick', { to: this.viewingDeviceId, x: coords.x, y: coords.y, button: 'left' });
            }
        });

        // View request modal buttons
        document.getElementById('accept-view-btn').addEventListener('click', () => {
            this.socket.emit('acceptView', {
                requesterSocketId: this.pendingRequestSocketId,
                targetDeviceId: this.deviceId
            });

            if (this.pendingRequestDeviceId && !this.trustedDevices.includes(this.pendingRequestDeviceId)) {
                this.trustedDevices.push(this.pendingRequestDeviceId);
                localStorage.setItem('trustedDevices', JSON.stringify(this.trustedDevices));
            }

            document.getElementById('view-request-modal').style.display = 'none';
            this.pendingRequestSocketId = null;
            this.pendingRequestDeviceId = null;
        });

        document.getElementById('reject-view-btn').addEventListener('click', () => {
            this.socket.emit('rejectView', {
                requesterSocketId: this.pendingRequestSocketId,
                targetDeviceId: this.deviceId
            });
            document.getElementById('view-request-modal').style.display = 'none';
            this.pendingRequestSocketId = null;
            this.pendingRequestDeviceId = null;
        });

        // Control request modal buttons
        document.getElementById('accept-control-btn').addEventListener('click', () => {
            this.socket.emit('acceptControl', { targetSocketId: this.pendingRequestSocketId });
            document.getElementById('control-request-modal').style.display = 'none';
            this.pendingRequestSocketId = null;
        });

        document.getElementById('reject-control-btn').addEventListener('click', () => {
            this.socket.emit('rejectControl', { targetSocketId: this.pendingRequestSocketId });
            document.getElementById('control-request-modal').style.display = 'none';
            this.pendingRequestSocketId = null;
        });

        // View selector buttons
        document.querySelectorAll('.view-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.setViewMode(btn.dataset.view);
            });
        });

        // Keyboard capture for remote control
        document.addEventListener('keydown', (e) => {
            if (this.remoteControlActive && this.viewingDeviceId &&
                document.activeElement.tagName !== 'INPUT' &&
                document.activeElement.tagName !== 'TEXTAREA') {
                this.socket.emit('keyDown', {
                    to: this.viewingDeviceId,
                    key: e.key,
                    code: e.code
                });
            }
        });

        document.addEventListener('keyup', (e) => {
            if (this.remoteControlActive && this.viewingDeviceId &&
                document.activeElement.tagName !== 'INPUT' &&
                document.activeElement.tagName !== 'TEXTAREA') {
                this.socket.emit('keyUp', {
                    to: this.viewingDeviceId,
                    key: e.key,
                    code: e.code
                });
            }
        });
        // Password Modal Submit
        document.getElementById('submit-password-btn').addEventListener('click', () => {
            const password = document.getElementById('prompt-password-input').value;
            if (this.connectTargetId) {
                this.connectToDevice(this.connectTargetId, password);
            }
        });
    }

    // Helper to extract ID from potentially pasted URL
    extractIdFromUrl(input) {
        if (!input) return null;
        if (input.includes('?connect=')) {
            try {
                const url = new URL(input);
                if (url.searchParams.has('connect')) {
                    return url.searchParams.get('connect').toUpperCase();
                }
            } catch (e) {
                const match = input.match(/\?connect=([A-Z0-9-]+)/i);
                if (match) return match[1].toUpperCase();
            }
        }
        return input.replace(/.*connect=/, '').toUpperCase();
    }

    // WebRTC Implementation
    async handleWebRTCOffer(data) {
        console.log('Received WebRTC offer from:', data.from);
        const pc = this.createPeerConnection(data.from);
        await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.socket.emit('webrtc-answer', { to: data.from, answer: answer });
    }

    async handleWebRTCAnswer(data) {
        console.log('Received WebRTC answer from:', data.from);
        const pc = this.peerConnections.get(data.from);
        if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        }
    }

    async handleWebRTCICECandidate(data) {
        const pc = this.peerConnections.get(data.from);
        if (pc) {
            await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        }
    }

    createPeerConnection(socketId) {
        const pc = new RTCPeerConnection(this.iceServers);
        this.peerConnections.set(socketId, pc);

        pc.onicecandidate = (event) => {
            if (event.candidate) {
                this.socket.emit('webrtc-ice-candidate', { to: socketId, candidate: event.candidate });
            }
        };

        if (this.isSharing && this.screenStream) {
            console.log('Adding local tracks to PeerConnection');
            this.screenStream.getTracks().forEach(track => {
                pc.addTrack(track, this.screenStream);
            });
        }

        pc.ontrack = (event) => {
            console.log('Received remote track');
            this.isUsingWebRTC = true;
            this.remoteVideoStream = event.streams[0];
            const remoteVideo = document.createElement('video');
            remoteVideo.srcObject = this.remoteVideoStream;
            remoteVideo.autoplay = true;
            remoteVideo.onloadedmetadata = () => {
                remoteVideo.play();
                updateCanvas();
            };

            // Periodically draw video to canvas to maintain existing display logic
            const updateCanvas = () => {
                if (this.isViewing && this.isUsingWebRTC) {
                    this.displayVideoOnCanvas(remoteVideo);
                    requestAnimationFrame(updateCanvas);
                }
            };
            // remoteVideo.onloadedmetadata will call updateCanvas
        };

        return pc;
    }

    displayVideoOnCanvas(video) {
        const container = document.getElementById('screen-display');
        const containerWidth = container.clientWidth || window.innerWidth;
        const containerHeight = container.clientHeight || window.innerHeight;

        if (this.canvas.width !== containerWidth || this.canvas.height !== containerHeight) {
            this.canvas.width = containerWidth;
            this.canvas.height = containerHeight;
        }

        const imgRatio = video.videoWidth / video.videoHeight;
        const containerRatio = containerWidth / containerHeight;

        let drawWidth, drawHeight;
        if (imgRatio > containerRatio) {
            drawWidth = containerWidth;
            drawHeight = containerWidth / imgRatio;
        } else {
            drawHeight = containerHeight;
            drawWidth = containerHeight * imgRatio;
        }

        const x = (containerWidth - drawWidth) / 2;
        const y = (containerHeight - drawHeight) / 2;

        this.ctx.fillStyle = '#000';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.drawImage(video, x, y, drawWidth, drawHeight);
    }

    connectToDevice(deviceId, password = null) {
        if (!deviceId) {
            this.showToast('error', 'Error', 'Please enter a Device ID');
            return;
        }

        const device = this.devices.get(deviceId);
        if (device && device.hasPassword && !password) {
            this.connectTargetId = deviceId;
            document.getElementById('password-prompt-modal').style.display = 'flex';
            document.getElementById('prompt-password-input').focus();
            return;
        }

        this.socket.emit('connectToDevice', {
            targetDeviceId: deviceId,
            password: password
        });

        // UI Update to show connecting status
        document.getElementById('view-status-main').textContent = 'Connecting...';
        document.getElementById('view-status-sub').textContent = `Establishing secure peer connection to ${deviceId}`;
        const pulse = document.querySelector('.pulse-ring');
        if (pulse) pulse.style.animationDuration = '0.5s'; // Faster pulse while connecting

        document.getElementById('password-prompt-modal').style.display = 'none';
        document.getElementById('prompt-password-input').value = '';
    }

    removeDevice(deviceId) {
        if (confirm(`Are you sure you want to disconnect device ${deviceId}?`)) {
            this.socket.emit('removeDevice', deviceId);
            this.showToast('info', 'Removing Device', `Request to remove ${deviceId} sent`);
        }
    }

    async startScreenShare() {
        try {
            // Get screen stream using getDisplayMedia
            this.screenStream = await navigator.mediaDevices.getDisplayMedia({
                video: {
                    displaySurface: 'monitor',
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                    frameRate: { ideal: this.getFrameRate() }
                },
                audio: false
            });

            // Create video element to capture frames
            this.videoElement = document.createElement('video');
            this.videoElement.srcObject = this.screenStream;
            this.videoElement.autoplay = true;
            this.videoElement.playsInline = true;

            await this.videoElement.play();

            // Set capture canvas size
            const settings = this.screenStream.getVideoTracks()[0].getSettings();
            this.captureCanvas.width = settings.width;
            this.captureCanvas.height = settings.height;

            // Update UI
            this.isSharing = true;
            document.getElementById('share-screen-btn').style.display = 'none';
            document.getElementById('stop-share-btn').style.display = 'flex';
            document.getElementById('share-status').style.display = 'block';
            document.getElementById('password-setup').style.display = 'none';

            const password = document.getElementById('share-password').value;

            // Notify server
            this.socket.emit('startScreenShare', {
                screenName: this.deviceName || 'My Screen',
                password: password
            });

            // Start capturing frames
            this.captureFrame();

            // Handle stream end
            this.screenStream.getVideoTracks()[0].onended = () => {
                this.stopScreenShare();
            };

            this.showToast('success', 'Screen Sharing', 'Your screen is now being shared');

        } catch (error) {
            console.error('Error starting screen share:', error);
            this.showToast('error', 'Error', 'Failed to start screen sharing: ' + error.message);
        }
    }

    getFrameRate() {
        switch (this.quality) {
            case 'ultra': return 60;
            case 'high': return 30;
            case 'medium': return 20;
            case 'low': return 10;
            case 'saver': return 5;
            default: return 20;
        }
    }

    captureFrame() {
        if (!this.isSharing) return;

        try {
            // Draw video frame to the HIDDEN capture canvas
            this.captureCtx.drawImage(this.videoElement, 0, 0);

            // Get quality settings (JPEG compression)
            let quality;
            switch (this.quality) {
                case 'ultra': quality = 0.95; break;
                case 'high': quality = 0.85; break;
                case 'medium': quality = 0.6; break;
                case 'low': quality = 0.4; break;
                case 'saver': quality = 0.2; break;
                default: quality = 0.6;
            }

            // Get canvas as data URL and send
            const frameData = this.captureCanvas.toDataURL('image/jpeg', quality);
            this.socket.emit('screenFrame', frameData);

            // Update FPS counter
            this.frameCount++;
            const now = Date.now();
            if (now - this.lastFpsUpdate >= 1000) {
                this.fps = this.frameCount;
                this.frameCount = 0;
                this.lastFpsUpdate = now;
                document.getElementById('fps-counter').textContent = `${this.fps} FPS`;
            }

            // Continue capturing
            requestAnimationFrame(() => this.captureFrame());
        } catch (error) {
            console.error('Error capturing frame:', error);
        }
    }

    stopScreenShare() {
        if (this.screenStream) {
            this.screenStream.getTracks().forEach(track => track.stop());
            this.screenStream = null;
        }

        this.isSharing = false;
        this.videoElement = null;

        document.getElementById('share-screen-btn').style.display = 'flex';
        document.getElementById('stop-share-btn').style.display = 'none';
        document.getElementById('share-status').style.display = 'none';

        this.socket.emit('stopScreenShare');

        this.showToast('info', 'Screen Sharing', 'Screen sharing has stopped');
    }

    startViewing() {
        this.isViewing = true;

        document.getElementById('no-screen').style.display = 'none';
        document.getElementById('screen-display').style.display = 'flex';

        // Find device name
        const device = this.devices.get(this.viewingDeviceId);
        document.getElementById('current-screen-name').textContent =
            device?.name || this.viewingDeviceId;

        document.getElementById('viewing-device-name').textContent =
            device?.name || this.viewingDeviceId;

        document.getElementById('current-connection').style.display = 'flex';
    }

    stopViewing() {
        this.viewingDeviceId = null;
        this.isViewing = false;
        this.remoteControlActive = false;
        this.remoteVideoStream = null;
        this.isUsingWebRTC = false;

        // Close all peer connections
        this.peerConnections.forEach(pc => pc.close());
        this.peerConnections.clear();

        // Clear canvas
        this.ctx.fillStyle = '#0a0e17';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        document.getElementById('no-screen').style.display = 'flex';
        document.getElementById('screen-display').style.display = 'none';
        document.getElementById('current-connection').style.display = 'none';
        document.getElementById('remote-control-overlay').classList.remove('active');

        // Reset status text
        document.getElementById('view-status-main').textContent = 'No Screen Connected';
        document.getElementById('view-status-sub').textContent = 'Enter a Device ID in the sidebar to start a secure remote session.';
        const pulse = document.querySelector('.pulse-ring');
        if (pulse) pulse.style.animationDuration = '3s'; // Reset pulse speed
    }

    handleHostDisconnected() {
        this.remoteControlActive = false;
        this.remoteVideoStream = null;
        this.isUsingWebRTC = false;

        this.peerConnections.forEach(pc => pc.close());
        this.peerConnections.clear();

        if (this.ctx && this.canvas) {
            this.ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
            this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            this.ctx.fillStyle = 'white';
            this.ctx.font = '24px Inter, sans-serif';
            this.ctx.textAlign = 'center';
            this.ctx.fillText('Host offline. Waiting to auto-reconnect...', this.canvas.width / 2, this.canvas.height / 2);
        }

        const mainStatus = document.getElementById('view-status-main');
        if (mainStatus) mainStatus.textContent = 'Waiting for Host...';
    }

    displayFrame(frameData) {
        if (!frameData) return;

        const img = new Image();
        img.onload = () => {
            if (!this.canvas || !this.ctx) return;

            // Maintain aspect ratio
            const container = document.getElementById('screen-display');
            if (!container) return;

            const containerWidth = container.clientWidth || window.innerWidth;
            const containerHeight = container.clientHeight || window.innerHeight;

            const imgRatio = img.width / img.height;
            const containerRatio = containerWidth / containerHeight;

            let drawWidth, drawHeight;
            if (imgRatio > containerRatio) {
                drawWidth = containerWidth;
                drawHeight = containerWidth / imgRatio;
            } else {
                drawHeight = containerHeight;
                drawWidth = containerHeight * imgRatio;
            }

            // Center the image
            const x = (containerWidth - drawWidth) / 2;
            const y = (containerHeight - drawHeight) / 2;

            // Resize canvas to match container if needed
            if (this.canvas.width !== containerWidth || this.canvas.height !== containerHeight) {
                this.canvas.width = containerWidth;
                this.canvas.height = containerHeight;
            }

            // Clear and draw
            this.ctx.fillStyle = '#000';
            this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            this.ctx.drawImage(img, x, y, drawWidth, drawHeight);

            // Update FPS
            this.frameCount++;
            const now = Date.now();
            if (now - this.lastFpsUpdate >= 1000) {
                this.fps = this.frameCount;
                this.frameCount = 0;
                this.lastFpsUpdate = now;
                document.getElementById('fps-counter').textContent = `${this.fps} FPS`;
            }
        };
        img.onerror = (e) => console.error("Frame loading error", e);
        img.src = frameData;
    }

    setViewMode(mode) {
        const canvas = document.getElementById('screen-canvas');

        switch (mode) {
            case 'full':
                canvas.style.width = '100vw';
                canvas.style.height = '100vh';
                break;
            case 'fit':
                canvas.style.width = '100%';
                canvas.style.height = '100%';
                canvas.style.objectFit = 'contain';
                break;
            case 'actual':
                canvas.style.width = 'auto';
                canvas.style.height = 'auto';
                canvas.style.objectFit = 'none';
                break;
        }
    }

    toggleFullscreen() {
        const elem = document.documentElement;

        if (!document.fullscreenElement) {
            if (elem.requestFullscreen) {
                elem.requestFullscreen();
            } else if (elem.webkitRequestFullscreen) {
                elem.webkitRequestFullscreen();
            } else if (elem.msRequestFullscreen) {
                elem.msRequestFullscreen();
            }
        } else {
            if (document.exitFullscreen) {
                document.exitFullscreen();
            } else if (document.webkitExitFullscreen) {
                document.webkitExitFullscreen();
            } else if (document.msExitFullscreen) {
                document.msExitFullscreen();
            }
        }
    }

    toggleChat() {
        const chatPanel = document.getElementById('chat-panel');
        chatPanel.classList.toggle('active');

        if (chatPanel.classList.contains('active')) {
            document.getElementById('chat-badge').style.display = 'none';
        }
    }

    sendChatMessage() {
        const input = document.getElementById('chat-input');
        const message = input.value.trim();

        if (message) {
            this.socket.emit('chatMessage', {
                message: message,
                deviceId: this.deviceId,
                to: this.viewingDeviceId || this.sharingToDeviceId || null
            });
            input.value = '';
        }
    }

    addChatMessage(data) {
        this.chatMessages.push(data);
        const chatMessages = document.getElementById('chat-messages');

        // Remove empty message if exists
        const emptyMsg = chatMessages.querySelector('.chat-empty');
        if (emptyMsg) emptyMsg.remove();

        // Check if message is from self
        const isSelf = data.deviceId === this.deviceId;
        const isSystem = data.deviceId === 'System';

        // Add new message
        const msgDiv = document.createElement('div');
        msgDiv.className = `chat-message ${isSystem ? 'system' : (isSelf ? 'sent' : 'received')}`;

        let contentHtml = this.escapeHtml(data.message);

        // Handle special file messages
        if (data.type === 'file') {
            contentHtml = `
                <div class="file-message">
                    <div class="file-icon"><i class="fas fa-file"></i></div>
                    <div class="file-info">
                        <div class="file-name">${this.escapeHtml(data.fileName)}</div>
                        <div class="file-meta">${this.formatBytes(data.fileSize || 0)}</div>
                    </div>
                </div>
            `;
        }

        msgDiv.innerHTML = `
            <div class="message-header">
                <span class="message-from">${isSystem ? '🤖' : (isSelf ? 'You' : data.deviceId.substr(0, 8))}</span>
                <span class="message-time">${new Date(data.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <div class="message-content">${contentHtml}</div>
        `;

        chatMessages.appendChild(msgDiv);
        chatMessages.scrollTop = chatMessages.scrollHeight;

        // Show badge if chat is hidden
        if (!document.getElementById('chat-panel').classList.contains('active')) {
            const badge = document.getElementById('chat-badge');
            badge.style.display = 'flex';
            badge.textContent = parseInt(badge.textContent || 0) + 1;
        }
    }

    formatBytes(bytes, decimals = 2) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
    }

    toggleKeyboard() {
        const keyboardPanel = document.getElementById('keyboard-panel');
        keyboardPanel.classList.toggle('active');

        if (keyboardPanel.classList.contains('active')) {
            document.getElementById('keyboard-input').focus();
        }
    }

    toggleRecording() {
        if (!this.isViewing && !this.isSharing) {
            this.showToast('error', 'Error', 'No screen available to record');
            return;
        }

        if (this.isRecording) {
            this.stopRecording();
        } else {
            this.startRecording();
        }
    }

    startRecording() {
        this.recordedChunks = [];
        let stream;

        // Optimization: Use WebRTC stream directly if available
        if (this.remoteVideoStream) {
            stream = this.remoteVideoStream;
        } else if (this.screenStream) {
            stream = this.screenStream;
        } else {
            try {
                stream = this.canvas.captureStream(30);
            } catch (e) {
                this.showToast('error', 'Error', 'Cannot capture stream');
                return;
            }
        }

        try {
            this.mediaRecorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
        } catch (e) {
            console.error('Recording error:', e);
            this.showToast('error', 'Recording Error', 'Your browser does not support recording webm.');
            try {
                this.mediaRecorder = new MediaRecorder(stream); // Fallback
            } catch (fallbackError) {
                return;
            }
        }

        this.mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                this.recordedChunks.push(event.data);
            }
        };

        this.mediaRecorder.onstop = () => {
            const blob = new Blob(this.recordedChunks, { type: 'video/webm' });
            const url = URL.createObjectURL(blob);
            const a = document.getElementById('record-download-link');
            a.href = url;
            a.download = `session-record-${Date.now()}.webm`;
            a.click();
            setTimeout(() => {
                URL.revokeObjectURL(url);
            }, 100);
            this.showToast('success', 'Recording Saved', 'Session recording has been downloaded');
        };

        this.mediaRecorder.start();
        this.isRecording = true;

        const recBtn = document.getElementById('tool-record');
        recBtn.style.color = 'var(--color-danger)';
        recBtn.classList.add('recording-pulse');

        this.showToast('success', 'Recording Started', 'Session is now being recorded');
    }

    stopRecording() {
        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            this.mediaRecorder.stop();
        }
        this.isRecording = false;

        const recBtn = document.getElementById('tool-record');
        recBtn.style.color = '';
        recBtn.classList.remove('recording-pulse');
    }

    sendFile(file) {
        if (file.size > 10 * 1024 * 1024) {
            this.showToast('error', 'File too large', 'Please send files under 10MB');
            return;
        }

        const reader = new FileReader();
        reader.onload = (e) => {
            const base64Data = e.target.result;
            const target = this.viewingDeviceId || this.sharingToDeviceId || null;
            if (this.isConnected) {
                this.socket.emit('fileTransfer', {
                    fileName: file.name,
                    fileType: file.type,
                    fileSize: file.size,
                    fileData: base64Data,
                    to: target
                });
                this.showToast('success', 'File Sent', `Sent ${file.name}`);

                // Add to own chat
                this.addChatMessage({
                    deviceId: this.deviceId,
                    type: 'file',
                    fileName: file.name,
                    fileSize: file.size,
                    message: `Sent ${file.name}`,
                    timestamp: Date.now()
                });
            }
        };
        reader.readAsDataURL(file);
    }

    handleIncomingFile(data) {
        const a = document.createElement('a');
        a.href = data.fileData;
        a.download = data.fileName;
        a.click();

        this.showToast('success', 'File Received', `Received ${data.fileName}`);

        this.addChatMessage({
            deviceId: 'System',
            type: 'file',
            fileName: data.fileName,
            fileSize: data.fileSize || 0,
            message: `Received ${data.fileName}`,
            timestamp: Date.now()
        });
    }

    takeScreenshot() {
        if (!this.isViewing && !this.isSharing) {
            this.showToast('error', 'Error', 'No screen to capture');
            return;
        }

        const link = document.createElement('a');
        link.download = `screenshot-${Date.now()}.png`;
        link.href = this.canvas.toDataURL('image/png');
        link.click();

        this.showToast('success', 'Screenshot', 'Screenshot saved');
    }

    disconnect() {
        if (this.isSharing) {
            this.stopScreenShare();
        }

        if (this.isViewing) {
            this.stopViewing();
        }

        if (this.socket) {
            this.socket.disconnect();
        }

        this.showToast('info', 'Disconnected', 'You have been disconnected');
    }

    showViewRequestModal(socketId) {
        document.getElementById('view-request-modal').style.display = 'flex';
    }

    showControlRequestModal(socketId) {
        document.getElementById('control-request-modal').style.display = 'flex';
    }

    showToast(type, title, message) {
        const container = document.getElementById('toast-container');
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;

        const icon = type === 'success' ? 'check-circle' :
            type === 'error' ? 'exclamation-circle' :
                type === 'warning' ? 'exclamation-triangle' : 'info-circle';

        toast.innerHTML = `
            <i class="fas fa-${icon}"></i>
            <div class="toast-content">
                <strong>${title}</strong>
                <p>${message}</p>
            </div>
            <button class="toast-close"><i class="fas fa-times"></i></button>
        `;

        container.appendChild(toast);

        // Close button
        toast.querySelector('.toast-close').addEventListener('click', () => {
            toast.remove();
        });

        // Auto remove after 5 seconds
        setTimeout(() => {
            if (toast.parentNode) {
                toast.remove();
            }
        }, 5000);
    }

    // Remote Cursor & Coordination Helpers
    handleRemoteMouseMove(data) {
        let cursor = this.remoteCursors.get(data.from);
        if (!cursor) {
            cursor = document.createElement('div');
            cursor.className = 'remote-cursor';
            cursor.innerHTML = `
                <i class="fas fa-mouse-pointer"></i>
                <div class="cursor-label">${data.from.substr(0, 6)}</div>
            `;
            document.getElementById('screen-container').appendChild(cursor);
            this.remoteCursors.set(data.from, cursor);
        }

        cursor.classList.add('active');

        // Calculate position relative to container
        const container = document.getElementById('screen-container');
        const x = data.x * container.offsetWidth;
        const y = data.y * container.offsetHeight;

        cursor.style.transform = `translate(${x}px, ${y}px)`;

        // Auto-hide after inactivity
        clearTimeout(cursor.hideTimeout);
        cursor.hideTimeout = setTimeout(() => {
            cursor.classList.remove('active');
        }, 3000);
    }

    handleRemoteMouseClick(data) {
        const container = document.getElementById('screen-container');
        const x = data.x * container.offsetWidth;
        const y = data.y * container.offsetHeight;

        const ripple = document.createElement('div');
        ripple.className = 'cursor-click-anim';
        ripple.style.left = `${x}px`;
        ripple.style.top = `${y}px`;
        container.appendChild(ripple);

        setTimeout(() => ripple.remove(), 400);
    }

    getNormalizedCoordinates(e) {
        const rect = this.canvas.getBoundingClientRect();

        // Basic normalization
        let x = (e.clientX - rect.left) / rect.width;
        let y = (e.clientY - rect.top) / rect.height;

        // Clamp to 0-1
        x = Math.max(0, Math.min(1, x));
        y = Math.max(0, Math.min(1, y));

        return { x, y };
    }

    showInstallPromo() {
        if (document.querySelector('.install-promo')) return;
        const promo = document.createElement('div');
        promo.className = 'install-promo glass';
        promo.style.cssText = 'position:fixed; bottom:80px; left:50%; transform:translateX(-50%); z-index:10000; padding:15px; border-radius:15px; display:flex; align-items:center; gap:15px; border:1px solid var(--accent-primary); background: rgba(15, 23, 42, 0.95); backdrop-filter: blur(10px); width: 90%; max-width: 400px;';
        promo.innerHTML = `
            <div style="font-size:24px;">🖥️</div>
            <div style="flex:1">
                <div style="font-weight:700; font-size:14px; color:white;">Download App</div>
                <div style="font-size:11px; color:var(--text-dim);">Install for full-screen sharing</div>
            </div>
            <button id="do-install" class="btn-accept" style="padding:8px 15px; font-size:12px; border-radius:8px; border:none; background:var(--accent-primary); color:white; cursor:pointer;">Install</button>
            <button id="close-promo" style="background:none; border:none; color:var(--text-dim); cursor:pointer;"><i class="fas fa-times"></i></button>
        `;
        document.body.appendChild(promo);

        promo.querySelector('#do-install').onclick = () => {
            if (this.deferredPrompt) {
                this.deferredPrompt.prompt();
                this.deferredPrompt.userChoice.then((choice) => {
                    if (choice.outcome === 'accepted') promo.remove();
                });
            }
        };
        promo.querySelector('#close-promo').onclick = () => promo.remove();
    }
}

// Initialize app
const app = new ScreenMirror();

// Make app accessible globally for onclick handlers
window.app = app;
