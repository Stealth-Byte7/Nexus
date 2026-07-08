import socket
import threading
import json
import time
import sys

BROADCAST_PORT = 9999
HOST = '0.0.0.0'
NODE_IPC_PORT = 5000 # This matches the port in server.js

MY_NAME = ""
MY_PORT = 0
gateway_connected = False
ipc_socket = None

def connect_to_node_gateway():
    """ Keeps trying to hook into our Node.js middleware server """
    global ipc_socket, gateway_connected
    while not gateway_connected:
        try:
            ipc_socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            ipc_socket.connect(('127.0.0.1', NODE_IPC_PORT))
            gateway_connected = True
            print("[CORE] Linked up with Node.js Gateway Bridge successfully.")
        except ConnectionRefusedError:
            time.sleep(2) 

def send_to_gateway(data_dict):
    """ Sends structured json data up to Node.js """
    global gateway_connected
    if gateway_connected and ipc_socket:
        try:
            ipc_socket.sendall(json.dumps(data_dict).encode('utf-8'))
        except Exception:
            gateway_connected = False

def listen_for_broadcasts():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        s.bind((HOST, BROADCAST_PORT))
        while True:
            data, addr = s.recvfrom(1024)
            payload = data.decode('utf-8')
            if payload.startswith("ANNOUNCE:"):
                _, peer_name, peer_port = payload.split(":")
                if int(peer_port) != MY_PORT and peer_name != MY_NAME:
                    # Added 'current_node' parameter below so Node can map the thread pipeline
                    send_to_gateway({"type": "DISCOVERY", "name": peer_name, "port": int(peer_port), "current_node": MY_NAME})

def send_broadcast_beacon():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        while True:
            if MY_PORT != 0:
                beacon_msg = f"ANNOUNCE:{MY_NAME}:{MY_PORT}".encode('utf-8')
                s.sendto(beacon_msg, ('255.255.255.255', BROADCAST_PORT))
            time.sleep(3)

def listen_for_messages():
    global MY_PORT
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((HOST, 0))
        MY_PORT = s.getsockname()[1]
        s.listen()
        while True:
            conn, addr = s.accept()
            threading.Thread(target=handle_incoming_stream, args=(conn,), daemon=True).start()

def handle_incoming_stream(conn):
    with conn:
        while True:
            try:
                data = conn.recv(1024)
                if not data: break
                raw_msg = data.decode('utf-8')
                if ":" in raw_msg:
                    sender, msg_content = raw_msg.split(":", 1)
                    # Send incoming messages straight to the Node.js server!
                    send_to_gateway({"type": "INCOMING_MSG", "from": sender.strip(), "msg": msg_content.strip()})
            except Exception:
                break

def listen_to_gateway_commands():
    """ Listens for any commands coming down from the Node.js UI server """
    global ipc_socket, gateway_connected, MY_NAME  # Added MY_NAME here!
    while True:
        if gateway_connected and ipc_socket:
            try:
                data = ipc_socket.recv(1024)
                if not data:
                    time.sleep(0.1)
                    continue
                packet = json.loads(data.decode('utf-8'))
                
                if packet.get("type") == "SET_IDENTITY":
                    MY_NAME = packet["username"]
                    print(f"[CORE IDENTITY LOCK] Engine successfully registered as: {MY_NAME}")

                if packet.get("type") == "OUTBOUND_MSG":
                    target_port = int(packet["target_port"])
                    msg_payload = packet["msg"]
                    
                    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as client_socket:
                        client_socket.connect(('127.0.0.1', target_port))
                        client_socket.sendall(f"{MY_NAME}: {msg_payload}".encode('utf-8'))
            except Exception:
                pass
        time.sleep(0.1)
if __name__ == "__main__":
    # Check if Node.js passed the username as a command-line argument
    if len(sys.argv) > 1:
        MY_NAME = sys.argv[1].strip()
    else:
        print("[ERROR] No username provided to the Core Engine. Exiting.")
        sys.exit(1)
    
    # Fire off all background worker tasks automatically
    threading.Thread(target=connect_to_node_gateway, daemon=True).start()
    threading.Thread(target=listen_for_messages, daemon=True).start()
    threading.Thread(target=listen_for_broadcasts, daemon=True).start()
    threading.Thread(target=send_broadcast_beacon, daemon=True).start()
    threading.Thread(target=listen_to_gateway_commands, daemon=True).start()
    
    print(f"[CORE ENGINE ACTIVE] Running autonomously for client: {MY_NAME}")
    
    while True: 
        time.sleep(1)