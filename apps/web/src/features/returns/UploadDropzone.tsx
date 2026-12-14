import { MAX_UPLOAD_BYTES } from '@heron/shared';
import { Alert, Group, Loader, Paper, Text } from '@mantine/core';
import { useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../../lib/errors';
import { useUploadReturnMutation } from './returnsApi';
import classes from './UploadDropzone.module.css';

/** Checks in the browser save a wasted upload; the API checks the same things again. */
function checkFile(file: File): string | null {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf'))
    return 'Only PDF files can be uploaded.';
  if (file.size > MAX_UPLOAD_BYTES) return 'The file is larger than 10 MB.';
  if (file.size === 0) return 'The file is empty.';
  return null;
}

export function UploadDropzone() {
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [upload, { isLoading, error, reset }] = useUploadReturnMutation();

  const send = async (file: File | undefined) => {
    reset();
    setLocalError(null);
    if (!file) return;
    const problem = checkFile(file);
    if (problem) return setLocalError(problem);
    try {
      const created = await upload(file).unwrap();
      navigate(`/returns/${created.id}`);
    } catch {
      // Shown below.
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void send(e.dataTransfer.files[0]);
  };

  const message = localError ?? (error ? errorMessage(error) : null);
  return (
    <>
      <Paper
        className={classes.zone}
        data-dragging={dragging || undefined}
        withBorder
        p="xl"
        role="button"
        tabIndex={0}
        aria-label="Upload a return form PDF"
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <Group justify="center" gap="md">
          {isLoading ? <Loader size="sm" /> : <span className={classes.icon}>📄</span>}
          <div>
            <Text fw={600}>
              {isLoading ? 'Uploading…' : 'Drop a return form here, or click to choose'}
            </Text>
            <Text size="sm" c="dimmed">
              PDF only, up to 10 MB. The form is read automatically after upload.
            </Text>
          </div>
        </Group>
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          data-testid="upload-input"
          onChange={(e) => {
            void send(e.currentTarget.files?.[0]);
            e.currentTarget.value = '';
          }}
        />
      </Paper>
      {message && (
        <Alert color="red" variant="light" mt="sm" role="alert">
          {message}
        </Alert>
      )}
    </>
  );
}
