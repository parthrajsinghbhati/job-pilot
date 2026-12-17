import { useCallback, useEffect, useState } from 'react';
import Dashboard from './Dashboard';
import Auth from './Auth';
import { Wordmark } from './WorkspaceNav';

function currentUser() {
  return localStorage.getItem('token') ? localStorage.getItem('user_id') : null;
}

export default function App() {
  const [userId, setUserId] = useState(currentUser);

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

  return userId ? (
    <Dashboard key={userId} userId={userId} onSessionExpired={handleSignOut} />
  ) : (
    <main className="auth-page">
      <div className="auth-intro">
        <Wordmark />
        <h1>Find your next role.</h1>
        <p>Discover openings, compare them with your experience, and keep track of where you apply.</p>
      </div>
      <Auth onAuth={setUserId} />
    </main>
  );
}
