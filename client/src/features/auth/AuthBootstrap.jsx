import { useEffect } from 'react';
import { startSession } from './sessionCoordinator.js';

export default function AuthBootstrap() {
  useEffect(startSession, []);
  return null;
}
