import { createHttpApi } from './http';
import { createLocalApi } from './local';
import type { Api } from './types';

// VITE_API_URL задан → работаем с сервером (PostgreSQL). Иначе — локальный демо-движок в браузере.
const apiUrl = import.meta.env.VITE_API_URL as string | undefined;
export const api: Api = apiUrl && import.meta.env.VITE_API_MODE !== 'local' ? createHttpApi(apiUrl) : createLocalApi();
export * from './types';
