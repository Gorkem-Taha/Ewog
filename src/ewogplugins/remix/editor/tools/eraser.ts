import { brushCanvas, render } from "@ewogplugins/remix/editor/components/Canvas";
import { currentSize, ToolDefinition } from "@ewogplugins/remix/editor/components/Toolbar";
import { Mouse } from "@ewogplugins/remix/editor/input";

export const EraseTool: ToolDefinition = {
    onMouseMove() {
        if (!Mouse.down) return;

        brushCanvas.lineCap = "round";
        brushCanvas.lineJoin = "round";
        brushCanvas.lineWidth = currentSize;

        brushCanvas.globalCompositeOperation = "destination-out";

        brushCanvas.beginPath();
        brushCanvas.moveTo(Mouse.prevX, Mouse.prevY);
        brushCanvas.lineTo(Mouse.x, Mouse.y);
        brushCanvas.stroke();

        brushCanvas.globalCompositeOperation = "source-over";

        render();
    },
    selected() {
        Mouse.event.on("move", this.onMouseMove);
    },
    unselected() {
        Mouse.event.off("move", this.onMouseMove);
    },
};
