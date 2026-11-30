type HeshBrandProps = {
  variant?: "full" | "compact" | "mark";
  tagline?: boolean;
  className?: string;
};

export function HeshBrand({ variant = "full", tagline = false, className = "" }: HeshBrandProps) {
  return (
    <span className={`hesh-brand hesh-brand-${variant} ${className}`.trim()} role="img" aria-label="HeshIoT">
      <img className="hesh-telemetry" src="/hesh-icon.svg?v=telemetry-reference" alt="" width={44} height={44} />
      {variant !== "mark" && <span className="hesh-brand-copy"><span className="hesh-wordmark"><strong>Hesh</strong><em className="hesh-word-iot">IoT</em></span>{tagline && <small>Make IoT simple.</small>}</span>}
    </span>
  );
}
