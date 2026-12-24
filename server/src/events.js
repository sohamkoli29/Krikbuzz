// In-process event bus between the simulator and the WebSocket hub.
// With REDIS_URL set, scale/bridge.js feeds it from Redis pub/sub (G1).
import { EventEmitter } from 'node:events';

export const bus = new EventEmitter();
bus.setMaxListeners(0);
