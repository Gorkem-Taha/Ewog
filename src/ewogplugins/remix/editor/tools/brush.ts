import { brushCanvas, ctx, render } from "@ewogplugins/remix/editor/components/Canvas";
import { currentSize, ToolDefinition } from "@ewogplugins/remix/editor/components/Toolbar";
import { Mouse } from "@ewogplugins/remix/editor/input";
import { line } from "@ewogplugins/remix/editor/utils/canvas";

export const BrushTool: ToolDefinition = {
    onMouseMove() {
        if (!Mouse.down || !ctx) return;

        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        brushCanvas.lineWidth = currentSize;

        line(Mouse.prevX, Mouse.prevY, Mouse.x, Mouse.y);

        render();
    },
    selected() {
        Mouse.event.on("move", this.onMouseMove);
    },
    unselected() {
        Mouse.event.off("move", this.onMouseMove);
    },
};
