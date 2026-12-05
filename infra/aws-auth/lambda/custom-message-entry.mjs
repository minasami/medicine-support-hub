import { makeCustomMessageHandler } from './custom-message.mjs';
export const handler = makeCustomMessageHandler({ log: (...args) => console.warn('[custom-message]', ...args) });
