import "./Divider.css";

import { classes } from "@utils/misc";
import type { ComponentPropsWithoutRef } from "react";

export type DividerProps = ComponentPropsWithoutRef<"hr">;

export function Divider({ className, ...restProps }: DividerProps) {
    return (
        <hr
            className={classes("vc-divider", className)}
            {...restProps}
        />
    );
}
