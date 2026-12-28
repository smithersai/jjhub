import { createHash, createPublicKey } from "node:crypto";
import { utils } from "ssh2";

const keyTypes = new Set([
  "ssh-rsa", "ssh-ed25519",
  "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521",
  "sk-ssh-ed25519@openssh.com", "sk-ecdsa-sha2-nistp256@openssh.com",
]);

// ssh2 understands the base algorithms but not OpenSSH security-key wrappers.
// Validate the wrapper's length-prefixed fields and pass just the underlying
// public key to ssh2. The fingerprint still covers the entire original blob.
function unwrapSecurityKey(keyType: string, bytes: Buffer) {
  let offset = 0;
  function field() {
    const size = bytes.readUInt32BE(offset);
    offset += 4;
    if (!size || offset + size > bytes.length) throw new Error("invalid security key field");
    const value = bytes.subarray(offset, offset + size);
    offset += size;
    return value;
  }
  if (field().toString() !== keyType) throw new Error("invalid security key type");
  const type = keyType.slice(3, -"@openssh.com".length);
  const start = offset;
  if (type.startsWith("ecdsa-")) field(); // curve
  field(); // public key
  const key = bytes.subarray(start, offset);
  field(); // application
  if (offset !== bytes.length) throw new Error("unexpected security key data");
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(type.length);
  return { type, blob: Buffer.concat([prefix, Buffer.from(type), key]) };
}

/** Parse exactly one OpenSSH public key and discard the optional comment. */
export function parseSSHPublicKey(raw: string) {
  const line = raw.trim();
  const [keyType, keyData] = line.split(/[ \t]+/, 2);
  if (!keyType || !keyTypes.has(keyType) || !keyData || /[\r\n\0]/.test(line)) {
    throw new Error("invalid ssh key format");
  }

  const bytes = Buffer.from(keyData, "base64");
  const base64 = bytes.toString("base64");
  if (!bytes.length || (keyData !== base64 && keyData !== base64.replace(/=+$/, ""))) {
    throw new Error("invalid ssh key data");
  }

  const { type, blob } = keyType.startsWith("sk-")
    ? unwrapSecurityKey(keyType, bytes)
    : { type: keyType, blob: bytes };
  const parsed = utils.parseKey(`${type} ${blob.toString("base64")}`);
  if (parsed instanceof Error || parsed.type !== type || !parsed.getPublicSSH().equals(blob)) {
    throw new Error("invalid ssh public key");
  }
  const key = createPublicKey(parsed.getPublicPEM());
  if (type === "ssh-rsa" && (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error("RSA keys require at least 2048 bits");
  }

  const digest = createHash("sha256").update(bytes).digest("base64").replace(/=+$/, "");
  return { keyType, fingerprint: `SHA256:${digest}`, canonicalKey: `${keyType} ${base64}` };
}
