import { AuthProvider } from '@/contexts/AuthContext';
import { FavoritesProvider } from '@/contexts/FavoritesContext';
import { reattachBackgroundDownloads } from '@/services/downloads';
import { Stack } from 'expo-router';
import React, { useEffect } from 'react';

export default function RootLayout() {
  useEffect(() => {
    void reattachBackgroundDownloads();
  }, []);

  return (
    <AuthProvider>
      <FavoritesProvider>
        {/* O ecrã /player decide a própria orientação (ver app/player.tsx):
            retrato enquanto escolhe episódio, paisagem só a reproduzir. */}
        <Stack screenOptions={{ headerShown: false }} />
      </FavoritesProvider>
    </AuthProvider>
  );
}