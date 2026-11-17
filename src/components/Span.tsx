import { Text, type TextProps } from "./Text";

export type SpanProps = TextProps<"span">;

export function Span({ children, size = "sm", weight = "normal", ...restProps }: SpanProps) {
    return (
        <Text tag="span" size={size} weight={weight} {...restProps}>
            {children}
        </Text>
    );
}
