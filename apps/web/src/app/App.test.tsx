import type { MeDto } from '@heron/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { mockApi } from '../test/mockApi';
import { App } from './App';
import { makeStore } from './store';

const agent: MeDto = {
  id: 2,
  name: 'Alex Lee',
  email: 'agent@northwind.test',
  role: 'agent',
  timezone: 'Europe/London',
  organisation: { id: 1, name: 'Northwind Retail', timezone: 'Europe/London', currency: 'GBP' },
};
const emptyPage = { items: [], page: 1, pageSize: 25, total: 0 };

function renderApp(path = '/') {
  window.history.pushState({}, '', path);
  return render(
    <Provider store={makeStore()}>
      <App />
    </Provider>,
  );
}

describe('sign-in flow', () => {
  it('sends a signed-out visitor to the sign-in page', async () => {
    mockApi({ 'GET /api/auth/me': { status: 401, body: { error: { code: 'UNAUTHENTICATED' } } } });
    renderApp('/customers');
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('shows the server message for wrong credentials', async () => {
    mockApi({
      'GET /api/auth/me': { status: 401 },
      'POST /api/auth/login': {
        status: 401,
        body: { error: { code: 'INVALID_CREDENTIALS', message: 'Incorrect email or password' } },
      },
    });
    renderApp('/login');
    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'agent@northwind.test' },
    });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'nope-nope-nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password');
  });

  it('signs in, sends the CSRF header, and shows only what an agent can use', async () => {
    let signedIn = false;
    const calls = mockApi({
      'GET /api/auth/me': () => (signedIn ? { status: 200, body: agent } : { status: 401 }),
      'POST /api/auth/login': () => {
        signedIn = true;
        return { status: 200, body: agent };
      },
      'GET /api/products': { status: 200, body: emptyPage },
    });
    renderApp('/products');
    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'agent@northwind.test' },
    });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'heron-demo-2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Products & stock' })).toBeInTheDocument();
    expect(screen.getByText('Customers')).toBeInTheDocument();
    expect(screen.queryByText('Users')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Add product' })).not.toBeInTheDocument();

    const login = calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/auth/login'));
    expect(login?.headers.get('X-Heron-Csrf')).toBe('1');
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/products'))).toBe(true));
  });

  it("blocks an agent who types the users page's address", async () => {
    mockApi({ 'GET /api/auth/me': { status: 200, body: agent } });
    renderApp('/users');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });
});
