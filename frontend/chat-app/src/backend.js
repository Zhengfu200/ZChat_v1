export const backendUrl = process.env.ZCHAT_BACKEND_URL
export const webSocketUrl = backendUrl.replace(/^http/, 'ws')
