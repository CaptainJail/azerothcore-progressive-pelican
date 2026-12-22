import { BRANDING } from "../branding";
import { Crest } from "./Crest";

interface BrandLogoProps {
  className?: string;
}

/** Logo configurable: usa BRANDING.logo.src o el sello vectorial por defecto. */
export function BrandLogo({ className }: BrandLogoProps) {
  if (BRANDING.logo.src) {
    return <img className={`${className ?? ""} brand-logo-image`} src={BRANDING.logo.src} alt={BRANDING.logo.alt} />;
  }
  return <Crest className={className} />;
}
