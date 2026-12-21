// In-process event bus between the simulator and the WebSocket hub.
// Day 26 (G1): swap this for Redis pub/sub so two hub instances get every ball.
import { EventEmitter } from 'node:events';

export const bus = new EventEmitter();
bus.setMaxListeners(0);
