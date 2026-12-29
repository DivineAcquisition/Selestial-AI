/** Stands in for "next/image": the agents' portraits come from the one offline file (../bundle.mjs puts them in). */
declare const __PICTURES__: Record<string, string>;
type Props = Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string | { src: string }; fill?: boolean; priority?: boolean; unoptimized?: boolean };

export default function Image({ src, alt, fill, priority, unoptimized, ...props }: Props) {
  void [fill, priority, unoptimized];
  const path = typeof src === "string" ? src : src.src;
  const found = Object.entries(__PICTURES__).find(([name]) => path.includes(name));
  // eslint-disable-next-line @next/next/no-img-element -- the review has no image optimizer
  return <img src={found?.[1] ?? path} alt={alt ?? ""} {...props} />;
}
