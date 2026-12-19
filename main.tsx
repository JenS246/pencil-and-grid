import { createRoot } from 'react-dom/client';
import './app/globals.css';
import './app/product.css';
import Page from './app/page';

createRoot(document.getElementById('root')!).render(<Page />);
