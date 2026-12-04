
import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import {
  uploadFile,
  getPreviewUrl,
  fileExists,
  deleteFile
} from '../services/storage.service';

async function testStorage() {

  const key =
    `tests/storage-test-${randomUUID()}.txt`;

  const content = Buffer.from(
    'CreatorStudio AI storage test'
  );

  let uploaded = false;

  try {

    console.log('Testing Cloudflare R2...');

    const result = await uploadFile(
      key,
      content,
      'text/plain'
    );

    uploaded = true;

    console.log('Upload successful:', result);

    const exists = await fileExists(key);

    if (!exists) {
      throw new Error('Uploaded file not found');
    }

    console.log('File exists:', exists);

    const url = await getPreviewUrl(key);

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error('Signed URL test failed');
    }

    const downloaded = await response.text();

    if (downloaded !== content.toString()) {
      throw new Error('Downloaded content mismatch');
    }

    console.log('Signed URL works');

    console.log('Downloaded content:', downloaded);

  } finally {

    if (uploaded) {

      await deleteFile(key);

      console.log('Test file deleted');
    }
  }

  const existsAfterDelete =
    await fileExists(key);

  if (existsAfterDelete) {
    throw new Error('Delete test failed');
  }

  console.log('All storage tests passed!');
}

testStorage().catch(error => {

  console.error('Storage test failed:', error);

  process.exitCode = 1;
});
