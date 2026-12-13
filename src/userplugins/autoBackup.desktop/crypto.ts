import { createCipheriv, createDecipheriv, pbkdf2, randomBytes } from "crypto";
import { promisify } from "util";

const MAGIC = Buffer.from("EWOGBAK1");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_SIZE = MAGIC.length + SALT_BYTES + IV_BYTES;
const derive = promisify(pbkdf2);

export const MAX_BYTES = 128 * 1024 * 1024;
const keyOf = (password: string, salt: Buffer) => derive(password, salt, 600_000, 32, "sha256");

export async function encryptBackup(text: string, password: string) {
    if (Buffer.byteLength(text, "utf8") > MAX_BYTES) throw new Error("Backup is too large.");
    const salt = randomBytes(SALT_BYTES);
    const iv = randomBytes(IV_BYTES);
    const header = Buffer.concat([MAGIC, salt, iv]);
    const cipher = createCipheriv("aes-256-gcm", await keyOf(password, salt), iv);
    cipher.setAAD(header);
    const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([header, cipher.getAuthTag(), data]);
}

export async function decryptBackup(bytes: Uint8Array, password: string) {
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (data.length <= HEADER_SIZE + TAG_BYTES || data.length > MAX_BYTES + HEADER_SIZE + TAG_BYTES ||
        !data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Invalid Ewog backup.");
    const salt = data.subarray(MAGIC.length, MAGIC.length + SALT_BYTES);
    const iv = data.subarray(MAGIC.length + SALT_BYTES, HEADER_SIZE);
    const decipher = createDecipheriv("aes-256-gcm", await keyOf(password, salt), iv);
    decipher.setAAD(data.subarray(0, HEADER_SIZE));
    decipher.setAuthTag(data.subarray(HEADER_SIZE, HEADER_SIZE + TAG_BYTES));
    return Buffer.concat([decipher.update(data.subarray(HEADER_SIZE + TAG_BYTES)), decipher.final()]).toString("utf8");
}
