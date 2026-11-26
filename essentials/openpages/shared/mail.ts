export const addressList = (text: string) => text.split(/[,;\s]+/).map((a) => a.trim()).filter(Boolean)
