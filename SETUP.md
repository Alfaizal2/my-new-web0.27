# 🚀 How to Install Node.js and Run Device Guardian

## Step 1: Install Node.js

### Option A: Download from Official Website (Recommended)

1. Visit: **https://nodejs.org/**
2. Download the **LTS (Long Term Support)** version for Windows
3. Run the downloaded installer (.msi file)
4. Follow the installation wizard:
   - Click "Next" 
   - Check "I accept the terms" 
   - Click "Next" through all options
   - Click "Install"
   - Click "Finish"

### Option B: Using Winget (Windows 10/11)

Open PowerShell or Command Prompt and run:
```powershell
winget install OpenJS.NodeJS.LTS
```

### Option C: Using Chocolatey

If you have Chocolatey installed:
```powershell
choco install nodejs-lts
```

---

## Step 2: Verify Installation

Open a new Command Prompt and run:
```bash
node --version
```
You should see something like: `v20.x.x` or `v18.x.x`

Also verify npm:
```bash
npm --version
```
You should see: `10.x.x` or higher

---

## Step 3: Run Device Guardian

1. Open Command Prompt
2. Navigate to the project folder:
   ```bash
   cd c:\Users\ELCOT\Desktop\NEW-PRO
   ```

3. Install dependencies:
   ```bash
   npm install
   ```

4. Start the server:
   ```bash
   npm start
   ```

5. You should see:
   ```
   ╔═══════════════════════════════════════════════════════════╗
   ║           ⚡ DEVICE GUARDIAN - MONITORING SYSTEM ⚡        ║
   ╠═══════════════════════════════════════════════════════════╣
   ║  Server running at: http://localhost:3000                 ║
   ║  Socket.io enabled: ✓                                     ║
   ║  Real-time monitoring: ACTIVE                             ║
   ╚═══════════════════════════════════════════════════════════╝
   ```

6. Open your browser and go to: **http://localhost:3000**

---

## Troubleshooting

### "npm is not recognized"
- Restart your Command Prompt after installing Node.js
- Or restart your computer

### Port 3000 is already in use
- Stop other programs using port 3000, or
- Change the port in `server.js`:
  ```javascript
  const PORT = process.env.PORT || 3000;  // Change 3000 to 8080
  ```

### Permission errors on Windows
- Open Command Prompt as Administrator
- Or run: `npm install --legacy-peer-deps`

---

## Quick Commands Summary

```bash
# Install dependencies
npm install

# Start server
npm start

# Stop server
# Press Ctrl+C in the terminal
```
