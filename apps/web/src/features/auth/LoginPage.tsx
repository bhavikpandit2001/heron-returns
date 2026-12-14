import { loginSchema, type LoginInput } from '@heron/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Button, Paper, PasswordInput, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from 'react-hook-form';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAppSelector } from '../../app/hooks';
import { errorMessage } from '../../lib/errors';
import { useLoginMutation, useMeQuery } from './authApi';
import { selectAuthStatus } from './authSlice';
import classes from './LoginPage.module.css';

export function LoginPage() {
  const status = useAppSelector(selectAuthStatus);
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const [login, { isLoading, error }] = useLoginMutation();
  // Already signed in (this page reloaded, or another tab signed in): go straight in.
  useMeQuery(undefined, { skip: status !== 'unknown' });
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  if (status === 'signedIn') return <Navigate to={from} replace />;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await login(values).unwrap();
      navigate(from, { replace: true });
    } catch {
      // Shown from `error` below.
    }
  });

  return (
    <div className={classes.wrap}>
      <Paper className={classes.card} p="xl" radius="lg" shadow="xl">
        <form onSubmit={onSubmit} noValidate>
          <Stack>
            <div className={classes.brand}>
              <span className={classes.logo}>H</span>
              <div>
                <Text fw={700} size="lg">
                  Heron Returns
                </Text>
                <Text size="sm" c="dimmed">
                  Sign in to your organisation
                </Text>
              </div>
            </div>
            <TextInput
              label="Email"
              type="email"
              autoComplete="username"
              autoFocus
              error={form.formState.errors.email?.message}
              {...form.register('email')}
            />
            <PasswordInput
              label="Password"
              autoComplete="current-password"
              error={form.formState.errors.password?.message}
              {...form.register('password')}
            />
            {error && (
              <Alert color="red" variant="light" role="alert">
                {errorMessage(error)}
              </Alert>
            )}
            <Button type="submit" loading={isLoading} fullWidth>
              Sign in
            </Button>
          </Stack>
        </form>
      </Paper>
    </div>
  );
}
