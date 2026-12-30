// The database and the sign-in service check the same two limits.
export const passwordFits = (password) => [...password].length >= 8 && new TextEncoder().encode(password).length <= 72
