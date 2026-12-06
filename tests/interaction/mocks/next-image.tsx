/** Stands in for "next/image" in the interaction harness: a plain image. */
type Props = Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string | { src: string }; fill?: boolean; priority?: boolean; unoptimized?: boolean };

const OPTIMIZER_ONLY = ["fill", "priority", "unoptimized"];

export default function Image({ src, alt, ...props }: Props) {
  const rest = Object.fromEntries(Object.entries(props).filter(([key]) => !OPTIMIZER_ONLY.includes(key)));
  // eslint-disable-next-line @next/next/no-img-element -- the harness has no image optimizer
  return <img src={typeof src === "string" ? src : src.src} alt={alt ?? ""} {...rest} />;
}
