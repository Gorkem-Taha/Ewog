import gitHash from "~git-hash";
import gitRemote from "~git-remote";

export { gitHash, gitRemote };

export const gitHashShort = gitHash.slice(0, 9);
export const VENCORD_USER_AGENT = `Ewog/${gitHash}${gitRemote ? ` (https://github.com/${gitRemote})` : ""}`;
export const VENCORD_USER_AGENT_HASHLESS = `Ewog${gitRemote ? ` (https://github.com/${gitRemote})` : ""}`;
