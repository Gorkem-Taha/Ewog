import "./AddonCard.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { Badge } from "@components/Badge";
import { Switch } from "@components/settings";
import { Text } from "@components/Text";
import { classNameFactory } from "@utils/css";
import { useRef } from "@webpack/common";
import type { MouseEventHandler, ReactNode } from "react";

import { EditableText } from "./EditableText";
import { useTruncatedText } from "./tabs/plugins/components/truncateText";

const cl = classNameFactory("vc-addon-");

interface Props {
    name: ReactNode;
    description: ReactNode;
    enabled: boolean;
    setEnabled: (enabled: boolean) => void;
    disabled?: boolean;
    isNew?: boolean;
    onMouseEnter?: MouseEventHandler<HTMLDivElement>;
    onMouseLeave?: MouseEventHandler<HTMLDivElement>;

    infoButton?: ReactNode;
    footer?: ReactNode;
    author?: ReactNode;

    customName?: string;
    customDescription?: string;
    onEditName?: (newName: string) => void;
    onEditDescription?: (newDescription: string) => void;
}

export function OnlineThemeCard({
    disabled,
    isNew,
    name,
    infoButton,
    footer,
    author,
    enabled,
    setEnabled,
    description,
    onMouseEnter,
    onMouseLeave,
    customName,
    onEditName,
}: Props) {
    const lang = useEwogLanguage();
    const titleRef = useRef<HTMLDivElement>(null);
    const titleContainerRef = useRef<HTMLDivElement>(null);
    const { truncated, containerRef } = useTruncatedText(description ? description.toString() : "");

    return (
        <div
            className={cl("card", { "card-disabled": disabled })}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
        >
            <div className={cl("header")}>
                <div className={cl("name-author")}>
                    <Text size="md" weight="bold" className={cl("name")}>
                        <div ref={titleContainerRef} className={cl("title-container")}>
                            <div
                                ref={titleRef}
                                className={cl("title")}
                                onMouseOver={() => {
                                    const title = titleRef.current!;
                                    const titleContainer = titleContainerRef.current!;

                                    title.style.setProperty("--offset", `${titleContainer.clientWidth - title.scrollWidth}px`);
                                    title.style.setProperty("--duration", `${Math.max(0.5, (title.scrollWidth - titleContainer.clientWidth) / 7)}s`);
                                }}
                            >
                                {onEditName ? (
                                    <EditableText
                                        value={customName || (name ? name.toString() : "")}
                                        onChange={onEditName}
                                        className={cl("editable")}
                                    />
                                ) : (
                                    customName || name
                                )}
                            </div>
                        </div>
                        {isNew && <Badge text={t("NEW", "YENİ", lang)} variant="danger" />}
                    </Text>

                    {!!author && (
                        <Text size="md" color="text-subtle" className={cl("author")}>
                            {author}
                        </Text>
                    )}
                </div>

                {infoButton}

                <Switch
                    checked={enabled}
                    onChange={setEnabled}
                    disabled={disabled}
                />
            </div>

            <div
                ref={containerRef}
                className={cl("note")}
                style={{ lineHeight: "1.25em", fontSize: "small" }}
                title={description ? description.toString() : ""}
            >
                {truncated}
            </div>

            {footer && <div className={cl("footer")}>{footer}</div>}
        </div>
    );
}
