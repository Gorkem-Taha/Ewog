export function uuidv4(prefix: string) {
    return `${prefix}${crypto.randomUUID()}`;
}
