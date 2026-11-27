import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [status, setStatus] = useState('idle');
  const [message, setMessage] = useState('');
  const hasToken = Boolean(token);

  async function verify() {
    setStatus('loading');
    setMessage('');
    try {
      const result = await api('/auth/verify-email', { method: 'POST', body: { token } });
      setMessage(result.message);
      setStatus('success');
    } catch (err) {
      setMessage(err.message);
      setStatus('error');
    }
  }

  return (
    <main className="auth-page" style={{gridTemplateColumns:'1fr'}}>
      <section className="auth-panel">
        <div className="auth-form">
          <div style={{display:'flex',alignItems:'center',gap:10}}>
            <span className="brand-mark" style={{width:38,height:38}}>PT</span>
            <span style={{fontWeight:750}}>PaperTrail AI</span>
          </div>
          <h1>{status === 'success' ? 'Email verified' : 'Verify your email'}</h1>
          <p className="subtitle">
            {message || (hasToken
              ? 'Confirm your email address to activate your PaperTrail account.'
              : 'This verification link is missing its token. Return to registration and submit your details again to receive a new link.')}
          </p>
          {status === 'success' ? (
            <Link className="btn-primary" style={{display:'block',width:'100%',marginTop:18,textAlign:'center',textDecoration:'none'}} to="/login">
              Go to login
            </Link>
          ) : !hasToken ? (
            <Link className="btn-primary" style={{display:'block',width:'100%',marginTop:18,textAlign:'center',textDecoration:'none'}} to="/register">
              Return to registration
            </Link>
          ) : (
            <button className="btn-primary" style={{width:'100%',marginTop:18}} disabled={status === 'loading'} onClick={verify}>
              {status === 'loading' ? 'Verifying…' : 'Verify email'}
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
