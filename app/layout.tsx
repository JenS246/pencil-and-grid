import type { Metadata } from 'next';
import './globals.css';
import './product.css';

export const metadata: Metadata = {
  title: 'Pencil & Grid — Make a crossword',
  description: 'Create, edit, share, and solve wonderfully handmade-feeling crosswords.',
  metadataBase: new URL('https://jens246.github.io/pencil-and-grid/'),
  openGraph: { title: 'Pencil & Grid', description: 'Make a crossword worth sharing.', type: 'website', images: [{ url: '/pencil-and-grid/og.png', width: 1200, height: 630, alt: 'Pencil & Grid crossword notebook' }] },
  twitter: { card: 'summary_large_image', title: 'Pencil & Grid', description: 'Make a crossword worth sharing.', images: ['/pencil-and-grid/og.png'] },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
