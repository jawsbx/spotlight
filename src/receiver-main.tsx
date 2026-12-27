import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { ReceiverApp } from './ReceiverApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ReceiverApp />
  </StrictMode>,
);
