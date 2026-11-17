import { PlusIcon } from "@components/Icons";
import { Paragraph } from "@components/Paragraph";
import { getIntlMessage } from "@utils/discord";
import { HTMLProps } from "react";

import { DecorationGridItem } from ".";

type DecorationGridCreateProps = HTMLProps<HTMLDivElement> & {
    onSelect: () => void;
};

export default function DecorationGridCreate(props: DecorationGridCreateProps) {
    return <DecorationGridItem
        {...props}
        isSelected={false}
    >
        <PlusIcon />
        <Paragraph
            size="xs"
            color="text-strong"
        >
            {getIntlMessage("CREATE")}
        </Paragraph>
    </DecorationGridItem >;
}
