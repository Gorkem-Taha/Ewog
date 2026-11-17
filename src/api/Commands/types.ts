import { Command } from "@vencord/discord-types";
export { ApplicationCommandInputType, ApplicationCommandOptionType, ApplicationCommandType } from "@vencord/discord-types/enums";

export interface VencordCommand extends Command {
    isVencordCommand?: boolean;
    rootCommand?: VencordCommand;
}
