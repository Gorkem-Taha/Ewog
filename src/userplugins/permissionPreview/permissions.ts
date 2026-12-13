interface Overwrite {
    allow: bigint;
    deny: bigint;
}

export function channelPermissions(
    base: bigint,
    roleIds: string[],
    overwrites: Record<string, Overwrite>,
    guildId: string,
    userId: string,
    bypass: boolean,
    inspected: bigint
) {
    if (bypass) return inspected;
    const apply = (value: bigint, overwrite?: Overwrite) => overwrite ? value & ~overwrite.deny | overwrite.allow : value;
    const everyone = apply(base, overwrites[guildId]);
    let allow = 0n;
    let deny = 0n;
    for (const role of roleIds) {
        if (role === guildId) continue;
        allow |= overwrites[role]?.allow ?? 0n;
        deny |= overwrites[role]?.deny ?? 0n;
    }
    return apply(everyone & ~deny | allow, overwrites[userId]);
}

export function overridePermission(overwrite: Overwrite, permission: bigint, choice: "inherit" | "allow" | "deny") {
    return {
        allow: (overwrite.allow & ~permission) | (choice === "allow" ? permission : 0n),
        deny: (overwrite.deny & ~permission) | (choice === "deny" ? permission : 0n)
    };
}
