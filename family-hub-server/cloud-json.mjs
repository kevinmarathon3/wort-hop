import { Storage } from '@google-cloud/storage';

export function cloudJsonState(bucket, object) {
  const file = new Storage().bucket(bucket).file(object);
  return {
    async load() {
      try {
        const [{ generation }] = await file.getMetadata();
        const [contents] = await file.bucket.file(object, { generation }).download();
        return { generation, data: JSON.parse(contents.toString()) };
      } catch (error) {
        if (error.code === 404) return { generation: 0, data: {} };
        throw error;
      }
    },
    save({ generation, data }) {
      return file.save(JSON.stringify(data), { resumable: false, contentType: 'application/json',
        preconditionOpts: { ifGenerationMatch: generation } });
    }
  };
}
