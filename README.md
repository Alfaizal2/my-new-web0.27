# 🛡️ Device Guardian - Smart Device Monitoring System

A real-time device monitoring dashboard built with Node.js, Express, and Socket.io. Monitor your device's CPU, memory, network, battery, and processes in real-time.

![Device Guardian](https://img.shields.io/badge/Version-1.0.0-06b6d4?style=for-the-badge)
![Node.js](https://img.shields.io/badge/Node.js-18+-339933?style=for-the-badge&logo=node.js)
![License](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)

## ✨ Features

- **Real-time Monitoring** - Live CPU, memory, and network stats updated every 2 seconds
- **Interactive Dashboard** - Beautiful dark-themed UI with charts and visualizations
- **Process Manager** - View running processes sorted by CPU/memory usage
- **Network Monitoring** - Track network interfaces, upload/download speeds
- **Battery Status** - Monitor battery percentage and charging status
- **Storage Analysis** - Visual disk usage across all mounted drives
- **Alert System** - Automatic alerts for high CPU, memory, or low battery
- **Responsive Design** - Works on desktop, tablet, and mobile devices
- **Multi-device Support** - Architecture ready for monitoring multiple devices

## 🚀 Quick Start

### Prerequisites

- Node.js 18 or higher
- npm or yarn

### Installation

1. Clone or download this repository
2. Navigate to the project directory
3. Install dependencies:

```bash
npm install
```

4. Start the server:

```bash
npm start
```

5. Open your browser and navigate to:
```
http://localhost:3000
```

## 📁 Project Structure

```
device-guardian/
├── public/
│   ├── index.html      # Main dashboard HTML
│   ├── styles.css      # Dashboard styling
│   └── app.js          # Frontend JavaScript
├── server.js           # Express server with Socket.io
├── package.json        # Project dependencies
└── README.md           # This file
```

## 🔧 Configuration

### Port Configuration

The server runs on port 3000 by default. To change it:

```bash
PORT=8080 npm start
```

### Monitoring Interval

Edit `server.js` to change the update frequency:

```javascript
// Change 2000 (ms) to your desired interval
setInterval(async () => {
    // ...
}, 2000);
```

## 🛠️ Tech Stack

- **Frontend**: HTML5, CSS3, JavaScript (ES6+), Chart.js
- **Backend**: Node.js, Express.js
- **Real-time**: Socket.io
- **System Info**: systeminformation

## 📊 API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/` | GET | Main dashboard |
| `/api/stats` | GET | Current system statistics |
| `/api/devices` | GET | List of connected devices |

## 🎨 Dashboard Preview

The dashboard includes:
- **Stats Cards**: CPU, Memory, Network, Battery
- **Charts**: Real-time CPU & Memory usage graphs
- **Process List**: Top 10 processes by resource usage
- **System Info**: OS, hostname, uptime, architecture
- **Alerts Panel**: Recent system alerts

## 🔐 Privacy & Ethics

This system is designed for:
- Personal device monitoring
- System health analysis
- Productivity tracking
- Remote device management (with permission)

All monitoring features require explicit user permission and run locally on the device.

## 📝 License

MIT License - See LICENSE file for details.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

---

Built with ❤️ using Node.js and Socket.io
