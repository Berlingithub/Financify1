import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Spinner } from 'react-bootstrap';
import { getMe } from '../api/api';

function ProtectedRoute({ children }) {
  const [status, setStatus] = useState('loading');
  const location = useLocation();
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const checkAuth = useCallback(() => {
    getMe()
      .then((res) => {
        if (!isMountedRef.current) return;
        setStatus(res.data.authenticated ? 'authed' : 'guest');
      })
      .catch(() => {
        if (!isMountedRef.current) return;
        setStatus((prev) => (prev === 'loading' ? 'guest' : prev));
      });
  }, []);

  useEffect(() => {
    checkAuth();
  }, [location.pathname, checkAuth]);

  useEffect(() => {
    const onFocus = () => checkAuth();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [checkAuth]);

  if (status === 'loading') {
    return (
      <div className="d-flex justify-content-center align-items-center" style={{ minHeight: '100vh' }}>
        <Spinner animation="border" role="status">
          <span className="visually-hidden">Loading...</span>
        </Spinner>
      </div>
    );
  }

  if (status === 'guest') {
    return <Navigate to="/signin" state={{ from: location }} replace />;
  }

  return children;
}

export default ProtectedRoute;
