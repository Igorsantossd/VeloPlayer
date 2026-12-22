import { useState, useEffect } from 'react';
import { Play } from 'lucide-react';
import { isValidHttpUrl } from '../lib/validators';

interface BrandLogoProps {
  logoUrl?: string;
  appName: string;
  accentPrimary: string;
  size?: 'sm' | 'md' | 'lg';
}

export function BrandLogo({ logoUrl, appName, accentPrimary, size = 'md' }: BrandLogoProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logoUrl]);

  const dims =
    size === 'sm' ? 'w-7 h-7 rounded-md' : size === 'lg' ? 'w-11 h-11 rounded-xl' : 'w-8 h-8 rounded-lg';
  const iconSize = size === 'sm' ? 'w-3.5 h-3.5' : size === 'lg' ? 'w-5 h-5' : 'w-4 h-4';

  const canRenderImg = Boolean(logoUrl && isValidHttpUrl(logoUrl) && !failed);

  if (canRenderImg) {
    return (
      <img
        src={logoUrl}
        alt={`Logotipo de ${appName}`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${dims} object-contain bg-[#181D2A] border border-[#232A3B] shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${dims} flex items-center justify-center shrink-0 text-white`}
      style={{ backgroundColor: accentPrimary }}
      aria-hidden="true"
    >
      <Play className={`${iconSize} fill-current translate-x-[1px]`} />
    </div>
  );
}
