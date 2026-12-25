import { useContext } from 'react';
import { ContainersContext } from '../contexts/ContainersContext';

export function useContainers() {
  const context = useContext(ContainersContext);
  if (!context) {
    throw new Error('useContainers must be used within ContainersProvider');
  }
  return context;
}
