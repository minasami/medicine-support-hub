import { register } from 'node:module';
register(new URL('./register-loader.mjs', import.meta.url).href, import.meta.url);
