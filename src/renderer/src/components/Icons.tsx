interface IconProps {
  name: string;
  size?: number;
}

const paths: Record<string, string> = {
  play: 'M8 5.14v14.72L19 12 8 5.14z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  next: 'M6 5.14 14.5 12 6 18.86V5.14zM16 5h2.5v14H16z',
  prev: 'M18 5.14V18.86L9.5 12 18 5.14zM5.5 5H8v14H5.5z',
  search: 'M10.5 3a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15zm0 2.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM15.1 13.7l5.2 5.2-1.4 1.4-5.2-5.2z',
  home: 'M12 3l9 8h-2.5v9h-4.5v-6h-4v6H5.5v-9H3z',
  library: 'M4 4h2.5v16H4zM8.5 4H11v16H8.5zM15.6 4.7l3.6 15.5-2.4.6-3.7-15.5z',
  settings:
    'M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zm8.4 5-2.1-.4a6.6 6.6 0 0 0 0-2.2l2.1-.4-.5-2-2.1.6a6.6 6.6 0 0 0-1.5-1.6l.9-2-1.8-1.1-1.3 1.8a6.6 6.6 0 0 0-2.2 0l-1.3-1.8L8.8 4.5l.9 2c-.6.4-1.1.9-1.5 1.6l-2.1-.6-.5 2 2.1.4a6.6 6.6 0 0 0 0 2.2l-2.1.4.5 2 2.1-.6c.4.7.9 1.2 1.5 1.6l-.9 2 1.8 1.1 1.3-1.8a6.6 6.6 0 0 0 2.2 0l1.3 1.8 1.8-1.1-.9-2c.6-.4 1.1-.9 1.5-1.6l2.1.6z',
  minimize: 'M5 12h14v2H5z',
  maximize: 'M6 6h12v12H6zm2 2v8h8V8z',
  close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z',
  chevronDown: 'M6.2 8.6 12 14.4l5.8-5.8L19.2 10 12 17.2 4.8 10z',
  like: 'M12 21s-7.5-4.7-10-9.3C.5 8 2.5 4.5 6 4.5c2 0 3.6 1 4.6 2.6h2.8C14.4 5.5 16 4.5 18 4.5c3.5 0 5.5 3.5 4 7.2-2.5 4.6-10 9.3-10 9.3z',
  wave: 'M3 12a4 4 0 0 1 4-4c2 0 3 1 4 3s2 3 4 3a4 4 0 1 0-4-4'
};

export function Icon({ name, size = 20 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      style={{ display: 'block' }}
    >
      <path d={paths[name] ?? ''} />
    </svg>
  );
}
