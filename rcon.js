const net = require("net");
const config = require("./config");

const SERVERDATA_AUTH = 3;
const SERVERDATA_EXECCOMMAND = 2;

function packet(id, type, payload) {
  const bodyLength = 4 + 4 + Buffer.byteLength(payload) + 2;
  const buffer = Buffer.alloc(4 + bodyLength);
  buffer.writeInt32LE(bodyLength, 0);
  buffer.writeInt32LE(id, 4);
  buffer.writeInt32LE(type, 8);
  buffer.write(payload, 12, "utf8");
  buffer.writeInt16LE(0, 12 + Buffer.byteLength(payload));
  return buffer;
}

class RconClient {
  constructor({ host, port, password, timeoutMs }) {
    this.host = host;
    this.port = port;
    this.password = password;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.pending = [];
    this.nextId = 1;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(
        {
          host: this.host,
          port: this.port,
          timeout: this.timeoutMs
        },
        resolve
      );

      this.socket = socket;
      socket.on("data", (chunk) => this.onData(chunk));
      socket.on("error", reject);
      socket.on("timeout", () => {
        socket.destroy(new Error("RCON timeout"));
      });
    });
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const length = this.buffer.readInt32LE(0);
      if (this.buffer.length < 4 + length) return;

      const raw = this.buffer.subarray(4, 4 + length);
      this.buffer = this.buffer.subarray(4 + length);
      const response = {
        id: raw.readInt32LE(0),
        type: raw.readInt32LE(4),
        payload: raw.subarray(8, raw.length - 2).toString("utf8")
      };
      const pending = this.pending.shift();
      if (pending) pending.resolve(response);
    }
  }

  send(type, payload) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.socket.write(packet(id, type, payload), (error) => {
        if (error) {
          const index = this.pending.findIndex((item) => item.resolve === resolve);
          if (index >= 0) this.pending.splice(index, 1);
          reject(error);
        }
      });
    });
  }

  async auth() {
    const response = await this.send(SERVERDATA_AUTH, this.password);
    if (response.id === -1) throw new Error("RCON authentication failed");
  }

  async command(command) {
    const response = await this.send(SERVERDATA_EXECCOMMAND, command);
    return response.payload;
  }

  close() {
    if (this.socket) this.socket.end();
  }
}

async function sendMinecraftCommand(command) {
  if (!config.RCON_ENABLED) {
    return {
      skipped: true,
      response: "RCON_DISABLED"
    };
  }

  if (!config.RCON_PASSWORD) {
    throw new Error("RCON_PASSWORD is empty");
  }

  const client = new RconClient({
    host: config.RCON_HOST,
    port: config.RCON_PORT,
    password: config.RCON_PASSWORD,
    timeoutMs: config.RCON_TIMEOUT_MS
  });

  await client.connect();
  try {
    await client.auth();
    const response = await client.command(command);
    return {
      skipped: false,
      response
    };
  } finally {
    client.close();
  }
}

module.exports = {
  sendMinecraftCommand
};
