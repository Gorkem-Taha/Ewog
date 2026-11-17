import { classNameFactory } from "@utils/css";

export const cl = classNameFactory("eq-trans-");

export interface Translation {
    text: string;
    src: string;
}

export type IconProps = {
    width?: number;
    height?: number;
};
