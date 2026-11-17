import { Text, type TextProps } from "./Text";

export type ParagraphProps = TextProps<"p">;

export function Paragraph({ children, size = "sm", weight = "normal", ...restProps }: ParagraphProps) {
    return (
        <Text tag="p" size={size} weight={weight} {...restProps}>
            {children}
        </Text>
    );
}
