import { Command } from "@ewog/discord-types";
export { ApplicationCommandInputType, ApplicationCommandOptionType, ApplicationCommandType } from "@ewog/discord-types/enums";

export interface EwogCommand extends Command {
    isEwogCommand?: boolean;
    rootCommand?: EwogCommand;
}
