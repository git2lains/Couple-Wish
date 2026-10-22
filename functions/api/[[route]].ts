import { handleApiRequest } from '../../src/server/worker-app';

export const onRequest = async (context: {
  request: Request;
  env: Record<string, any>;
  params: Record<string, any>;
}): Promise<Response> => {
  return handleApiRequest(context.request, context.env);
};
