import { useCallback, useEffect, useState } from 'react';
import Dashboard from './Dashboard';
import Auth from './Auth';
import { createPublicDemo } from './publicDemo';
import type api from './api';
import { Wordmark } from './WorkspaceNav';

function currentUser() {
  return localStorage.getItem('token') ? localStorage.getItem('user_id') : null;
}

export default function App() {
  const [userId, setUserId] = useState(currentUser);
  const [demo, setDemo] = useState<typeof api | null>(null);

  useEffect(() => {
    const onStorageChange = () => setUserId(currentUser());
    window.addEventListener('storage', onStorageChange);
    return () => window.removeEventListener('storage', onStorageChange);
  }, []);

  const handleSignOut = useCallback(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('user_id');
    setUserId(null);
  }, []);

  const exitDemo = useCallback(() => setDemo(null), []);
  if (demo && !userId) {
    return <Dashboard userId="public-demo" onSessionExpired={exitDemo} client={demo} publicDemo />;
  }
  return userId ? (
    <Dashboard key={userId} userId={userId} onSessionExpired={handleSignOut} />
  ) : (
    <main className="auth-page">
      <div className="auth-intro">
        <Wordmark />
        <h1>Find your next role.</h1>
        <p>Discover openings, compare them with your experience, and keep track of where you apply.</p>
      </div>
      <div>
        <Auth onAuth={setUserId} />
        <button type="button" className="jp-button jp-secondary w-full mt-3" onClick={() => setDemo(createPublicDemo())}>Try a sample demo</button>
      </div>
    </main>
  );
}
