export default function ExampleWiggle({ wiggle, children }: { wiggle: "x" | "y" | "xy", children: string; }) {
    return children.split("").map((x, i) => (
        <span key={i}>
            <span
                className={`wiggle-inner wiggle-inner-${wiggle}`}
                style={{
                    animationDelay: `${(i * 25) % 1200}ms`,
                }}
            >
                {x}
            </span>
        </span>
    ));
}
