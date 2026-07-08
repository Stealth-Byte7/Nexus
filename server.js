const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const net = require('net'); 
const { spawn } = require('child_process'); 

const app = express();
const server = http.createServer(app);
const io = new Server(server, { 
    cors: { 
        origin: ["http://127.0.0.1:5500", "http://localhost:5500", "http://localhost:4000"],
        methods: ["GET", "POST"]
    } 
});

const WEB_PORT = 4000;
const PYTHON_IPC_PORT = 5000; 

let activePeers = {};
let pythonProcesses = []; 
let userSockets = {}; 
let offlineQueue = {}; 

io.on('connection', (socket) => {
    console.log(`[UI] Browser Dashboard linked: ${socket.id}`);
    socket.emit('peer_list', Object.keys(activePeers));

    socket.on('ui_register_profile', (data) => {
        const username = data.username.trim();
        console.log(`[GATEWAY] Spawning background mesh engine for identity: ${username}`);
        socket.username = username;
        
        if (!userSockets[username]) userSockets[username] = {};
        userSockets[username].uiSocket = socket;

        const pyEngine = spawn('python3', ['node.py', username], { cwd: __dirname });

        pyEngine.stdout.on('data', (stdoutData) => {
            console.log(`[PYTHON ENGINE (${username})]: ${stdoutData.toString().trim()}`);
        });
        pythonProcesses.push(pyEngine);
    });

    socket.on('ui_send_message', (data) => {
        console.log(`[UI -> OUTBOUND] ${socket.username} routing to ${data.target}: ${data.message}`);
        
        const targetPort = activePeers[data.target];
        const senderPySocket = userSockets[socket.username]?.pySocket;

        if (targetPort && senderPySocket) {
            const commandPacket = {
                type: "OUTBOUND_MSG",
                target_port: targetPort,
                msg: data.message
            };
            senderPySocket.write(JSON.stringify(commandPacket));
        } else {
            console.log(`[QUEUE] ${data.target} is offline. Buffering data packet in escrow.`);
            if (!offlineQueue[data.target]) offlineQueue[data.target] = [];
            offlineQueue[data.target].push({ from: socket.username, msg: data.message });
        }
    });

    socket.on('ui_request_refresh_peers', () => {
        socket.emit('peer_list', Object.keys(activePeers));
    });

    socket.on('disconnect', () => {
        if (socket.username && userSockets[socket.username]) {
            delete userSockets[socket.username].uiSocket;
        }
    });
});

const pythonBridge = net.createServer((socket) => {
    let assignedUser = null;

    socket.on('data', (data) => {
        try {
            const rawPayload = data.toString();
            const packet = JSON.parse(rawPayload);
            
            if (packet.type === 'DISCOVERY') {
                activePeers[packet.name] = packet.port;
                
                if (!assignedUser) {
                    assignedUser = packet.current_node; 
                    if (!userSockets[assignedUser]) userSockets[assignedUser] = {};
                    userSockets[assignedUser].pySocket = socket;
                    console.log(`[BRIDGE] Core pipeline locked for profile: ${assignedUser}`);
                }
                
                io.emit('peer_list', Object.keys(activePeers));

                if (offlineQueue[packet.name] && offlineQueue[packet.name].length > 0) {
                    console.log(`[FLUSH] Node ${packet.name} came online. Transmitting buffered queue packets.`);
                    offlineQueue[packet.name].forEach(queuedMsg => {
                        const targetUi = userSockets[packet.name]?.uiSocket;
                        if (targetUi) {
                            targetUi.emit('ui_receive_message', { from: queuedMsg.from, msg: queuedMsg.msg });
                        }
                    });
                    offlineQueue[packet.name] = [];
                }
            } 
            else if (packet.type === 'INCOMING_MSG') {
                const recipient = assignedUser; 
                const targetUiSocket = userSockets[recipient]?.uiSocket;

                if (targetUiSocket) {
                    targetUiSocket.emit('ui_receive_message', { from: packet.from, msg: packet.msg });
                    console.log(`[BRIDGE] Private packet delivered securely to ${recipient}'s screen.`);
                } else {
                    io.emit('ui_receive_message', { from: packet.from, msg: packet.msg });
                }
            }
        } catch (err) { }
    });
});

pythonBridge.listen(PYTHON_IPC_PORT, () => {
    console.log(`[INTERNAL] IPC Bridge listening for Python on port ${PYTHON_IPC_PORT}`);
});

server.listen(WEB_PORT, () => {
    console.log(`[WEB SYSTEM] Nexus Web Gateway running on http://localhost:${WEB_PORT}`);
});

process.on('exit', () => {
    pythonProcesses.forEach(proc => proc.kill());
});