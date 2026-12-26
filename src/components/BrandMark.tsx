import { useTheme } from '../context/ThemeContext.tsx';

/** Theme-matched QwantEj app icon from `public/icons/{light,dark}`. */
export function BrandMark({ className = 'h-8 w-8' }: { className?: string }) {
  const { resolvedTheme } = useTheme();
  return (
    <img
      src={
        resolvedTheme === 'dark'
          ? '/icons/dark/icon-128.png'
          : '/icons/light/icon-128.png'
      }
      alt=""
      aria-hidden="true"
      width={36}
      height={36}
      className={`${className} shrink-0 rounded-lg`}
    />
  );
}
