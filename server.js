const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// Device ID storage file
const DEVICE_ID_FILE = path.join(__dirname, 'device-id.json');

// Generate or load unique device ID
function getDeviceId() {
    try {
        if (fs.existsSync(DEVICE_ID_FILE)) {
            const data = JSON.parse(fs.readFileSync(DEVICE_ID_FILE, 'utf8'));
            return data.deviceId;
        }
    } catch (e) {
        console.log('Error reading device ID:', e);
    }

    // Generate new unique ID (format: XXXX-XXXX-XXXX)
    const id = [
        crypto.randomBytes(2).toString('hex').toUpperCase(),
        crypto.randomBytes(2).toString('hex').toUpperCase(),
        crypto.randomBytes(2).toString('hex').toUpperCase()
    ].join('-');

    // Save to file
    try {
        fs.writeFileSync(DEVICE_ID_FILE, JSON.stringify({ deviceId: id, created: Date.now() }));
    } catch (e) {
        console.log('Error saving device ID:', e);
    }

    return id;
}

function generateDeviceId() {
    return [
        crypto.randomBytes(2).toString('hex').toUpperCase(),
        crypto.randomBytes(2).toString('hex').toUpperCase(),
        crypto.randomBytes(2).toString('hex').toUpperCase()
    ].join('-');
}

// Get this server's device ID
const SERVER_DEVICE_ID = getDeviceId();

// Store connected devices and their screen streams
const devices = new Map();

// Device structure:
//   id: string,           // Unique device ID (e.g., "ABCD-1234-EFGH")
//   socketId: string,    // Socket connection ID
//   name: string,        // Device name
//   password: string,    // Access password (optional)
//   isSharing: boolean,  // Whether sharing screen
//   connectedAt: timestamp,
//   screenWidth: number,
//   screenHeight: number
// }

console.log(`
╔═══════════════════════════════════════════════════════════╗
║           🖥️ SCREEN MIRROR - REMOTE DESKTOP 🖥️          ║
╠═══════════════════════════════════════════════════════════╣
║  Your Device ID: ${SERVER_DEVICE_ID.padEnd(43)}║
║  Server running at: http://localhost:3000                   ║
║  Socket.io enabled: ✓                                      ║
║  Screen sharing: ACTIVE                                    ║
╚═══════════════════════════════════════════════════════════╝
`);

// Socket.io connection handling
io.on('connection', (socket) => {
    console.log(`New connection: ${socket.id}`);

    // Register device
    socket.on('register', (data) => {
        const deviceId = data.deviceId || generateDeviceId();
        const deviceName = data.deviceName || `Device-${deviceId}`;

        // Store or update device
        devices.set(deviceId, {
            id: deviceId,
            socketId: socket.id,
            name: deviceName,
            password: data.password || null, // Password for access
            isSharing: false,
            connectedAt: Date.now(),
            screenWidth: data.screenWidth || 1920,
            screenHeight: data.screenHeight || 1080
        });

        // Join device-specific room
        socket.join(deviceId);

        console.log(`Device registered: ${deviceId} (${deviceName})`);

        // Send back confirmation
        socket.emit('registered', {
            success: true,
            deviceId: deviceId,
            message: 'Device registered successfully'
        });

        // Broadcast to all devices the updated device list
        broadcastDeviceList();
    });

    // Start screen sharing
    socket.on('startScreenShare', (data) => {
        const device = getDeviceBySocketId(socket.id);
        if (device) {
            device.isSharing = true;
            device.screenName = data.screenName || device.name;
            if (data.password) device.password = data.password; // Update password if provided
            console.log(`Screen share started: ${device.id}`);

            // Broadcast to all
            io.emit('deviceScreenStarted', {
                deviceId: device.id,
                deviceName: device.name,
                hasPassword: !!device.password
            });

            broadcastDeviceList();
        }
    });

    // WebRTC Signaling
    socket.on('webrtc-offer', (data) => {
        broadcastToDevice(data.to, 'webrtc-offer', {
            from: socket.id,
            offer: data.offer
        });
    });

    socket.on('webrtc-answer', (data) => {
        broadcastToDevice(data.to, 'webrtc-answer', {
            from: socket.id,
            answer: data.answer
        });
    });

    socket.on('webrtc-ice-candidate', (data) => {
        broadcastToDevice(data.to, 'webrtc-ice-candidate', {
            from: socket.id,
            candidate: data.candidate
        });
    });

    // Send screen frame to specific device
    socket.on('screenFrame', (data) => {
        const device = getDeviceBySocketId(socket.id);
        if (device && device.isSharing) {
            // Broadcast frame to all devices viewing this screen
            io.to(device.id).emit('screenFrame', {
                deviceId: device.id,
                frame: data,
                timestamp: Date.now()
            });
        }
    });

    // Stop screen sharing
    socket.on('stopScreenShare', () => {
        const device = getDeviceBySocketId(socket.id);
        if (device) {
            device.isSharing = false;
            console.log(`Screen share stopped: ${device.id}`);

            io.emit('deviceScreenStopped', { deviceId: device.id });
            broadcastDeviceList();
        }
    });

    // Connect to remote device (request to view their screen)
    socket.on('connectToDevice', (data) => {
        const targetDeviceId = typeof data === 'string' ? data : data.targetDeviceId;
        const password = typeof data === 'string' ? null : data.password;

        const targetDevice = devices.get(targetDeviceId);
        const requesterDevice = getDeviceBySocketId(socket.id);

        if (targetDevice) {
            // Verify password if set
            if (targetDevice.password && targetDevice.password !== password) {
                return socket.emit('error', { message: 'Incorrect password' });
            }

            // Notify target device
            const targetSocket = io.sockets.sockets.get(targetDevice.socketId);
            if (targetSocket) {
                targetSocket.emit('viewRequest', {
                    from: socket.id,
                    deviceId: requesterDevice ? requesterDevice.id : null,
                    deviceName: requesterDevice ? requesterDevice.name : 'Unknown Device',
                    requestId: generateRequestId()
                });
                socket.emit('connectionRequestSent', { targetDeviceId: targetDeviceId });
            }
        } else {
            socket.emit('error', { message: 'Device not found or offline' });
        }
    });

    // Accept view request
    socket.on('acceptView', (data) => {
        const requesterSocket = io.sockets.sockets.get(data.requesterSocketId);
        if (requesterSocket) {
            // CRITICAL: Join the target device's room to receive screen frames
            requesterSocket.join(data.targetDeviceId);

            requesterSocket.emit('viewAccepted', {
                deviceId: data.targetDeviceId,
                from: socket.id
            });
        }
    });

    // Reject view request
    socket.on('rejectView', (data) => {
        const requesterSocket = io.sockets.sockets.get(data.requesterSocketId);
        if (requesterSocket) {
            requesterSocket.emit('viewRejected', {
                deviceId: data.targetDeviceId
            });
        }
    });

    // Remote control events
    socket.on('requestControl', (targetDeviceId) => {
        const targetDevice = devices.get(targetDeviceId);
        if (targetDevice) {
            const targetSocket = io.sockets.sockets.get(targetDevice.socketId);
            if (targetSocket) {
                targetSocket.emit('controlRequest', {
                    from: socket.id,
                    requestId: generateRequestId()
                });
            }
        }
    });

    socket.on('acceptControl', (data) => {
        const targetSocket = io.sockets.sockets.get(data.targetSocketId);
        if (targetSocket) {
            targetSocket.emit('controlGranted', { from: socket.id });
        }
    });

    socket.on('rejectControl', (data) => {
        const targetSocket = io.sockets.sockets.get(data.targetSocketId);
        if (targetSocket) {
            targetSocket.emit('controlRejected', { from: socket.id });
        }
    });

    // Mouse events
    socket.on('mouseMove', (data) => {
        broadcastToDevice(data.to, 'remoteMouseMove', { from: socket.id, x: data.x, y: data.y });
    });

    socket.on('mouseClick', (data) => {
        broadcastToDevice(data.to, 'remoteMouseClick', { from: socket.id, x: data.x, y: data.y, button: data.button });
    });

    socket.on('mouseDown', (data) => {
        broadcastToDevice(data.to, 'remoteMouseDown', { from: socket.id, x: data.x, y: data.y, button: data.button });
    });

    socket.on('mouseUp', (data) => {
        broadcastToDevice(data.to, 'remoteMouseUp', { from: socket.id, x: data.x, y: data.y, button: data.button });
    });

    socket.on('mouseWheel', (data) => {
        broadcastToDevice(data.to, 'remoteMouseWheel', { from: socket.id, deltaX: data.deltaX, deltaY: data.deltaY });
    });

    // Keyboard events
    socket.on('keyDown', (data) => {
        broadcastToDevice(data.to, 'remoteKeyDown', { from: socket.id, key: data.key, code: data.code });
    });

    socket.on('keyUp', (data) => {
        broadcastToDevice(data.to, 'remoteKeyUp', { from: socket.id, key: data.key, code: data.code });
    });

    // Chat messages
    socket.on('chatMessage', (data) => {
        const messageData = {
            from: socket.id,
            deviceId: data.deviceId,
            message: data.message,
            timestamp: Date.now()
        };

        if (data.to) {
            broadcastToDevice(data.to, 'chatMessage', messageData);
        } else {
            io.emit('chatMessage', messageData);
        }
    });

    // File Transfer
    socket.on('fileTransfer', (data) => {
        if (data.to) {
            broadcastToDevice(data.to, 'fileTransfer', data);
        } else {
            // broadcast to all except sender
            socket.broadcast.emit('fileTransfer', data);
        }
    });

    // Remove/Disconnect a device
    socket.on('removeDevice', (targetDeviceId) => {
        const device = devices.get(targetDeviceId);
        if (device) {
            const targetSocket = io.sockets.sockets.get(device.socketId);
            if (targetSocket) {
                targetSocket.disconnect(true);
            }
            devices.delete(targetDeviceId);
            broadcastDeviceList();
            console.log(`Device removed manually: ${targetDeviceId}`);
        }
    });

    // Disconnect
    socket.on('disconnect', () => {
        const device = getDeviceBySocketId(socket.id);

        if (device) {
            console.log(`Device disconnected: ${device.id}`);
            devices.delete(device.id);

            io.emit('deviceDisconnected', { deviceId: device.id });
            broadcastDeviceList();
        }
    });

    // Get device list
    socket.on('getDevices', () => {
        broadcastDeviceList(socket);
    });

    // Get server device ID
    socket.on('getServerId', () => {
        socket.emit('serverId', { deviceId: SERVER_DEVICE_ID });
    });
});

// Helper functions
function generateDeviceId() {
    return [
        crypto.randomBytes(2).toString('hex').toUpperCase(),
        crypto.randomBytes(2).toString('hex').toUpperCase(),
        crypto.randomBytes(2).toString('hex').toUpperCase()
    ].join('-');
}

function generateRequestId() {
    return crypto.randomBytes(8).toString('hex');
}

function getDeviceBySocketId(socketId) {
    for (const [id, device] of devices) {
        if (device.socketId === socketId) {
            return device;
        }
    }
    return null;
}

function broadcastDeviceList(excludeSocket = null) {
    const deviceList = Array.from(devices.values()).map(d => ({
        id: d.id,
        name: d.name,
        isSharing: d.isSharing,
        connectedAt: d.connectedAt,
        screenWidth: d.screenWidth,
        screenHeight: d.screenHeight
    }));

    if (excludeSocket) {
        excludeSocket.emit('deviceList', deviceList);
    } else {
        io.emit('deviceList', deviceList);
    }
}

function broadcastToDevice(deviceId, event, data) {
    const device = devices.get(deviceId);
    if (device) {
        const socket = io.sockets.sockets.get(device.socketId);
        if (socket) {
            socket.emit(event, data);
        }
    }
}

// API routes
app.get('/api/server-id', (req, res) => {
    res.json({ deviceId: SERVER_DEVICE_ID });
});

app.get('/api/devices', (req, res) => {
    const deviceList = Array.from(devices.values()).map(d => ({
        id: d.id,
        name: d.name,
        isSharing: d.isSharing,
        connectedAt: d.connectedAt
    }));
    res.json(deviceList);
});

// New API for connection status
app.get('/api/connect-status/:deviceId', (req, res) => {
    const deviceId = req.params.deviceId;
    const device = devices.get(deviceId);

    if (device) {
        res.json({
            status: 'online',
            isSharing: device.isSharing,
            deviceId: device.id,
            name: device.name
        });
    } else {
        res.status(404).json({ status: 'offline', message: 'Device not found' });
    }
});

app.get('/api/connect/:deviceId', (req, res) => {
    res.redirect(`/?connect=${req.params.deviceId}`);
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`\n🎉 Screen Mirror is ready!`);
    console.log(`   Your Device ID: ${SERVER_DEVICE_ID}`);
    console.log(`   Share this ID with others to let them connect to your screen\n`);
});
