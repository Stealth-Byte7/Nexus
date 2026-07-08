const socket = io('http://10.183.165.36:4000', { transports: ['websocket'] });
let currentTarget = null;
let myIdentity = ""; 
let myEmail = "";

const messageCache = JSON.parse(localStorage.getItem('nexus_chat_history')) || {};
const unreadCounts = {};
const systemContacts = ["iyanu", "peter", "ola", "david"];
let onlinePeers = [];

document.addEventListener("DOMContentLoaded", () => {
    const savedName = localStorage.getItem('nexus_username');
    const savedEmail = localStorage.getItem('nexus_email');
    
    if (savedName && savedEmail) {
        myIdentity = savedName;
        myEmail = savedEmail;
        setupUIAuthenticatedState();
    } else {
        const regModal = document.getElementById('registrationModal');
        if (regModal) {
            regModal.classList.remove('d-none');
        }
    }
    
    const msgInput = document.getElementById('messageInput');
    if (msgInput) {
        msgInput.addEventListener('input', (e) => {
            document.getElementById('sendBtn').disabled = !e.target.value.trim();
        });
        msgInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && e.target.value.trim() && currentTarget) {
                sendMessage();
            }
        });
    }
    renderContactList();
});

function setupUIAuthenticatedState() {
    socket.emit('ui_register_profile', { username: myIdentity, email: myEmail });
    const myIdentLabel = document.getElementById('myIdent');
    if (myIdentLabel) myIdentLabel.innerText = myIdentity;
    
    const myAvatar = document.getElementById('myAvatar');
    if (myAvatar) myAvatar.innerText = myIdentity.charAt(0).toUpperCase();
}

socket.on('peer_list', (livePeers) => {
    onlinePeers = livePeers;
    renderContactList();
});

function renderContactList() {
    const listDiv = document.getElementById('peerList');
    if (!listDiv) return;
    listDiv.innerHTML = '';
    
    const contactsToDisplay = systemContacts.filter(p => p !== myIdentity);

    contactsToDisplay.forEach(peer => {
        const isOnline = onlinePeers.includes(peer);
        const isSelected = currentTarget === peer;
        
        const history = messageCache[peer] || [];
        const lastMsgObj = history[history.length - 1];
        const lastMsgText = lastMsgObj ? lastMsgObj.msg : "No messages yet";
        const lastMsgTime = lastMsgObj ? lastMsgObj.time : "";

        const card = document.createElement('div');
        card.className = `peer-card ${isSelected ? 'active' : ''}`;
        card.onclick = () => selectPeer(peer, card);
        
        const statusDotClass = isOnline ? 'status-dot-active' : 'status-dot-offline';
        const unreadCount = unreadCounts[peer] || 0;
        
        const badgeHTML = unreadCount > 0 
            ? `<span class="badge bg-success rounded-circle px-2 py-1 small ms-2">${unreadCount}</span>` 
            : '';

        card.innerHTML = `
            <div class="avatar-wrapper">
                <div class="avatar">${peer.charAt(0).toUpperCase()}</div>
                <div class="status-badge-container">
                    <span class="${statusDotClass}"></span>
                </div>
            </div>
            <div class="card-details">
                <div class="card-meta">
                    <h3 class="peer-name">${peer}</h3>
                    <span class="meta-time">${lastMsgTime}</span>
                </div>
                <div class="card-subtext">
                    <p class="last-msg">${lastMsgText}</p>
                    ${badgeHTML}
                </div>
            </div>
        `;
        listDiv.appendChild(card);
    });
}

socket.on('ui_receive_message', (data) => {
    if (!data.from) return;
    
    if (!messageCache[data.from]) messageCache[data.from] = [];
    
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    messageCache[data.from].push({ sender: data.from, msg: data.msg, time: timestamp });
    localStorage.setItem('nexus_chat_history', JSON.stringify(messageCache));

    if (currentTarget !== data.from) {
        unreadCounts[data.from] = (unreadCounts[data.from] || 0) + 1;
        socket.emit('ui_request_refresh_peers'); 
    } else {
        renderActiveChatStream();
    }
    renderContactList(); 
});

function registerUIProfile() {
    const nameInput = document.getElementById('usernameInput');
    const emailInput = document.getElementById('emailInput');
    if (!nameInput || !emailInput) return;
    
    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    if (!name || !email) return;

    myIdentity = name;
    myEmail = email;

    localStorage.setItem('nexus_username', name);
    localStorage.setItem('nexus_email', email);

    const regModal = document.getElementById('registrationModal');
    if (regModal) regModal.classList.add('d-none');
    
    setupUIAuthenticatedState();
    renderContactList();
}

function selectPeer(name, element) {
    currentTarget = name;
    unreadCounts[name] = 0;

    const welcome = document.getElementById('welcomeScreen');
    if (welcome) welcome.classList.add('d-none');

    document.getElementById('activePeerName').innerText = name;
    
    const isOnline = onlinePeers.includes(name);
    document.getElementById('activePeerStatus').innerText = isOnline ? "online" : "offline";
    document.getElementById('activeChatAvatar').innerText = name.charAt(0).toUpperCase();

    document.getElementById('messageInput').disabled = false;
    document.getElementById('messageInput').focus();
    
    document.querySelectorAll('.peer-card').forEach(c => c.classList.remove('active'));
    element.classList.add('active');

    renderActiveChatStream();
    renderContactList(); 
}

function sendMessage() {
    const input = document.getElementById('messageInput');
    const msg = input.value.trim();
    if (!msg || !currentTarget) return;

    socket.emit('ui_send_message', { target: currentTarget, message: msg });

    if (!messageCache[currentTarget]) messageCache[currentTarget] = [];
    
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    messageCache[currentTarget].push({ sender: myIdentity, msg: msg, time: timestamp });
    localStorage.setItem('nexus_chat_history', JSON.stringify(messageCache));

    renderActiveChatStream();
    renderContactList(); 
    input.value = '';
    const sendBtn = document.getElementById('sendBtn');
    if (sendBtn) sendBtn.disabled = true;
}

function renderActiveChatStream() {
    const chatBox = document.getElementById('chatBox');
    if (!chatBox) return;
    chatBox.innerHTML = ''; 

    const history = messageCache[currentTarget] || [];

    history.forEach(packet => {
        const wrapper = document.createElement('div');
        const isMe = packet.sender === myIdentity;
        
        wrapper.className = `bubble-wrapper ${isMe ? 'outbound' : 'inbound'}`;
        wrapper.innerHTML = `
            <div class="msg-bubble ${isMe ? 'msg-outbound' : 'msg-inbound'}">
                <span>${packet.msg}</span>
                <span class="bubble-time">${packet.time || ''}</span>
            </div>
        `;
        chatBox.appendChild(wrapper);
    });

    chatBox.scrollTop = chatBox.scrollHeight;
}