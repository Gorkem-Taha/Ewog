import { type EwogLanguage, t } from "@api/EwogI18n";
import { getAuroraAudioBoost } from "@userplugins/audioVisualizer.desktop/bus";
import { classNameFactory } from "@utils/css";
import { useEffect, useRef, useState } from "@webpack/common";
import type { CSSProperties } from "react";

const cl = classNameFactory("vc-earkaplan-");

export type AuroraPresetId = "owog" | "northern" | "ocean" | "sunset";

export interface AuroraPreset {
    id: AuroraPresetId;
    label: string;
    labelTr: string;
    gradient: string;
    rgb: [number, number, number];
    base: [number, number, number];
    primary: [number, number, number];
    secondary: [number, number, number];
    accent: [number, number, number];
}

export const AURORA_PRESETS: Record<AuroraPresetId, AuroraPreset> = {
    owog: {
        id: "owog",
        label: "Ewog Violet",
        labelTr: "Ewog Mor",
        gradient: "radial-gradient(ellipse at 22% 24%, rgba(168, 85, 247, 0.52), transparent 56%), radial-gradient(ellipse at 78% 32%, rgba(236, 72, 153, 0.38), transparent 56%), linear-gradient(160deg, #0a0614 0%, #150b2b 52%, #080710 100%)",
        rgb: [168, 85, 247],
        base: [0.04, 0.024, 0.082],
        primary: [0.66, 0.33, 0.97],
        secondary: [0.92, 0.28, 0.6],
        accent: [0.39, 0.4, 0.95]
    },
    northern: {
        id: "northern",
        label: "Northern Lights",
        labelTr: "Kuzey Işıkları",
        gradient: "radial-gradient(ellipse at 24% 24%, rgba(52, 211, 153, 0.5), transparent 56%), radial-gradient(ellipse at 76% 34%, rgba(56, 189, 248, 0.4), transparent 56%), linear-gradient(160deg, #040d12 0%, #071b22 52%, #050a12 100%)",
        rgb: [52, 211, 153],
        base: [0.02, 0.052, 0.072],
        primary: [0.18, 0.84, 0.59],
        secondary: [0.2, 0.72, 0.96],
        accent: [0.54, 0.36, 0.94]
    },
    ocean: {
        id: "ocean",
        label: "Midnight Ocean",
        labelTr: "Gece Okyanusu",
        gradient: "radial-gradient(ellipse at 22% 28%, rgba(56, 189, 248, 0.5), transparent 56%), radial-gradient(ellipse at 78% 26%, rgba(20, 184, 166, 0.38), transparent 56%), linear-gradient(160deg, #040812 0%, #081830 52%, #040710 100%)",
        rgb: [56, 189, 248],
        base: [0.018, 0.036, 0.082],
        primary: [0.18, 0.68, 0.98],
        secondary: [0.08, 0.74, 0.68],
        accent: [0.22, 0.36, 0.88]
    },
    sunset: {
        id: "sunset",
        label: "Sunset Glow",
        labelTr: "Gün Batımı",
        gradient: "radial-gradient(ellipse at 24% 26%, rgba(251, 146, 60, 0.5), transparent 56%), radial-gradient(ellipse at 76% 30%, rgba(244, 63, 94, 0.42), transparent 56%), linear-gradient(160deg, #12070c 0%, #240d1a 52%, #0d0610 100%)",
        rgb: [251, 146, 60],
        base: [0.072, 0.024, 0.044],
        primary: [0.98, 0.52, 0.22],
        secondary: [0.95, 0.24, 0.42],
        accent: [0.68, 0.24, 0.76]
    }
};

export function getAuroraPresetLabel(id: AuroraPresetId, lang?: EwogLanguage): string {
    const preset = AURORA_PRESETS[id];
    return t(preset.label, preset.labelTr, lang);
}

export const AURORA_PRESET_ORDER: readonly AuroraPresetId[] = [
    "owog",
    "northern",
    "ocean",
    "sunset"
];

export function isValidAuroraPreset(value: unknown): value is AuroraPresetId {
    return value === "owog" || value === "northern" || value === "ocean" || value === "sunset";
}

export interface AuroraShaderProps {
    preset: AuroraPresetId;
    speed: number;
    intensity: number;
    paused: boolean;
    style?: CSSProperties;
}

const FRAME_INTERVAL_MS = 33;
const MAX_DPR = 1.25;

const VERTEX_SHADER = `
attribute vec2 a_pos;
void main() {
    gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;

uniform float u_time;
uniform vec2 u_resolution;
uniform float u_intensity;
uniform float u_audio;
uniform vec3 u_base;
uniform vec3 u_primary;
uniform vec3 u_secondary;
uniform vec3 u_accent;

float curtain(vec2 uv, float t, float freq, float phase, float yOffset, float spread) {
    float wave = sin(uv.x * freq + t + phase) * (0.12 + u_audio * 0.055)
        + sin(uv.x * (freq * 1.85) - t * 0.72 + phase * 1.7) * (0.065 + u_audio * 0.03)
        + cos(uv.x * (freq * 0.55) + t * 0.45) * 0.05;
    float d = uv.y - (yOffset + wave);
    float band = exp(-abs(d) * spread) * smoothstep(-0.32, 0.08, d);
    float shimmer = 0.72 + 0.28 * sin(uv.x * (freq * 4.2) + t * 1.4 + uv.y * 2.5);
    return band * shimmer;
}

void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution;
    float aspect = u_resolution.x / max(u_resolution.y, 1.0);
    float t = u_time * 0.55;
    float audioBoost = clamp(u_audio, 0.0, 1.0);
    float dynIntensity = u_intensity * (1.0 + audioBoost * 0.42);

    vec3 col = mix(u_base * 0.65, u_base * (1.5 + audioBoost * 0.25), smoothstep(0.0, 1.0, uv.y));

    vec2 p1 = vec2((uv.x - 0.26 - 0.08 * sin(t * 0.4)) * aspect, uv.y - 0.62 - 0.06 * cos(t * 0.35));
    vec2 p2 = vec2((uv.x - 0.76 + 0.08 * cos(t * 0.32)) * aspect, uv.y - 0.46 + 0.06 * sin(t * 0.42));
    float glow1 = exp(-dot(p1, p1) * 1.65);
    float glow2 = exp(-dot(p2, p2) * 1.85);
    col += (u_primary * glow1 * 0.28 + u_accent * glow2 * 0.24) * dynIntensity;

    float c1 = curtain(uv, t * 0.9, 3.1, 0.0, 0.56, 5.2);
    float c2 = curtain(uv, -t * 0.75, 4.3, 2.1, 0.48, 6.0);
    float c3 = curtain(uv, t * 0.6, 2.4, 4.4, 0.68, 4.6);

    vec3 aurora = u_primary * c1 * 0.82
        + u_secondary * c2 * 0.68
        + u_accent * c3 * 0.58;

    col += aurora * dynIntensity * (0.45 + 0.55 * smoothstep(0.05, 0.85, uv.y));

    vec2 vc = uv - 0.5;
    col *= 1.0 - dot(vc, vc) * 0.42;

    col = col / (1.0 + col * 0.32);

    float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    gl_FragColor = vec4(clamp(col + dither, 0.0, 1.0), 1.0);
}
`;

interface GlResources {
    gl: WebGLRenderingContext;
    program: WebGLProgram;
    vertexShader: WebGLShader;
    fragmentShader: WebGLShader;
    buffer: WebGLBuffer;
    uTime: WebGLUniformLocation | null;
    uResolution: WebGLUniformLocation | null;
    uIntensity: WebGLUniformLocation | null;
    uAudio: WebGLUniformLocation | null;
    uBase: WebGLUniformLocation | null;
    uPrimary: WebGLUniformLocation | null;
    uSecondary: WebGLUniformLocation | null;
    uAccent: WebGLUniformLocation | null;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

function initGlResources(canvas: HTMLCanvasElement): GlResources | null {
    const gl = canvas.getContext("webgl", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: "low-power"
    });
    if (!gl) return null;

    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    if (!vertexShader) return null;

    const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!fragmentShader) {
        gl.deleteShader(vertexShader);
        return null;
    }

    const program = gl.createProgram();
    if (!program) {
        gl.deleteShader(vertexShader);
        gl.deleteShader(fragmentShader);
        return null;
    }

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        gl.deleteShader(vertexShader);
        gl.deleteShader(fragmentShader);
        return null;
    }

    const buffer = gl.createBuffer();
    if (!buffer) {
        gl.deleteProgram(program);
        gl.deleteShader(vertexShader);
        gl.deleteShader(fragmentShader);
        return null;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 3, -1, -1, 3]),
        gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, "a_pos");
    if (posLoc < 0) {
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        gl.deleteShader(vertexShader);
        gl.deleteShader(fragmentShader);
        return null;
    }

    gl.useProgram(program);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    return {
        gl,
        program,
        vertexShader,
        fragmentShader,
        buffer,
        uTime: gl.getUniformLocation(program, "u_time"),
        uResolution: gl.getUniformLocation(program, "u_resolution"),
        uIntensity: gl.getUniformLocation(program, "u_intensity"),
        uAudio: gl.getUniformLocation(program, "u_audio"),
        uBase: gl.getUniformLocation(program, "u_base"),
        uPrimary: gl.getUniformLocation(program, "u_primary"),
        uSecondary: gl.getUniformLocation(program, "u_secondary"),
        uAccent: gl.getUniformLocation(program, "u_accent")
    };
}

export function AuroraShader({ preset, speed, intensity, paused, style }: AuroraShaderProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [fallback, setFallback] = useState(false);

    const presetRef = useRef<AuroraPresetId>(preset);
    const speedRef = useRef(speed);
    const intensityRef = useRef(intensity);
    const pausedRef = useRef(paused);

    const drawStaticRef = useRef<(() => void) | null>(null);
    const syncLoopRef = useRef<(() => void) | null>(null);

    presetRef.current = preset;
    speedRef.current = speed;
    intensityRef.current = intensity;
    pausedRef.current = paused;

    useEffect(() => {
        if (fallback) return;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const resources = initGlResources(canvas);
        if (!resources) {
            setFallback(true);
            return;
        }

        const {
            gl,
            program,
            vertexShader,
            fragmentShader,
            buffer,
            uTime,
            uResolution,
            uIntensity,
            uAudio,
            uBase,
            uPrimary,
            uSecondary,
            uAccent
        } = resources;
        let disposed = false;
        let rafId = 0;
        let elapsedSec = 0;
        let lastTickMs = 0;
        let lastDrawMs = 0;

        function resizeCanvas() {
            if (!canvas || disposed) return;
            const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
            const width = Math.max(1, Math.floor(window.innerWidth * dpr));
            const height = Math.max(1, Math.floor(window.innerHeight * dpr));
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }
            gl.viewport(0, 0, width, height);
        }

        function drawFrame() {
            if (disposed || !canvas || gl.isContextLost()) return;
            const activePreset = AURORA_PRESETS[presetRef.current];
            const clampedIntensity = Math.max(0.2, Math.min(1, intensityRef.current / 100));

            gl.useProgram(program);
            gl.uniform1f(uTime, elapsedSec);
            gl.uniform2f(uResolution, canvas.width, canvas.height);
            gl.uniform1f(uIntensity, clampedIntensity);
            gl.uniform1f(uAudio, getAuroraAudioBoost());
            gl.uniform3fv(uBase, activePreset.base);
            gl.uniform3fv(uPrimary, activePreset.primary);
            gl.uniform3fv(uSecondary, activePreset.secondary);
            gl.uniform3fv(uAccent, activePreset.accent);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }

        function stopLoop() {
            if (rafId !== 0) {
                cancelAnimationFrame(rafId);
                rafId = 0;
            }
            lastTickMs = 0;
            lastDrawMs = 0;
        }

        function tick(now: number) {
            if (disposed || pausedRef.current) {
                rafId = 0;
                return;
            }
            rafId = requestAnimationFrame(tick);

            if (lastDrawMs !== 0 && now - lastDrawMs < FRAME_INTERVAL_MS) {
                return;
            }

            if (lastTickMs !== 0) {
                const dtSec = Math.min(Math.max(0, (now - lastTickMs) / 1000), 0.1);
                elapsedSec += dtSec * speedRef.current;
            }
            lastTickMs = now;
            lastDrawMs = now;
            drawFrame();
        }

        function syncLoop() {
            if (disposed) return;
            if (pausedRef.current) {
                stopLoop();
                return;
            }
            if (rafId === 0) {
                lastTickMs = 0;
                lastDrawMs = 0;
                rafId = requestAnimationFrame(tick);
            }
        }

        function handleResize() {
            resizeCanvas();
            drawFrame();
        }

        function handleContextLost(event: Event) {
            event.preventDefault();
            stopLoop();
            if (!disposed) {
                setFallback(true);
            }
        }

        drawStaticRef.current = drawFrame;
        syncLoopRef.current = syncLoop;

        resizeCanvas();
        drawFrame();
        syncLoop();

        window.addEventListener("resize", handleResize);
        canvas.addEventListener("webglcontextlost", handleContextLost);

        return () => {
            disposed = true;
            stopLoop();
            drawStaticRef.current = null;
            syncLoopRef.current = null;
            window.removeEventListener("resize", handleResize);
            canvas.removeEventListener("webglcontextlost", handleContextLost);

            if (!gl.isContextLost()) {
                gl.deleteBuffer(buffer);
                gl.deleteShader(vertexShader);
                gl.deleteShader(fragmentShader);
                gl.deleteProgram(program);
            }
        };
    }, [fallback]);

    useEffect(() => {
        syncLoopRef.current?.();
    }, [paused]);

    useEffect(() => {
        if (paused) {
            drawStaticRef.current?.();
        }
    }, [preset, intensity, paused]);

    if (fallback) {
        const activePreset = AURORA_PRESETS[preset];
        return (
            <div
                className={cl("aurora")}
                style={{
                    ...style,
                    background: activePreset.gradient,
                    opacity: Math.max(0.25, Math.min(1, intensity / 100))
                }}
            />
        );
    }

    return <canvas ref={canvasRef} className={cl("aurora")} style={style} />;
}
