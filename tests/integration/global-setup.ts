import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RabbitMQContainer } from '@testcontainers/rabbitmq';
import type { TestProject } from 'vitest/node';
import { POSTGRES_IMAGE, RABBITMQ_IMAGE } from '../support/images.js';

declare module 'vitest' {
  interface ProvidedContext {
    postgresUrl: string;
    rabbitmqUrl: string;
    rabbitmqContainerId: string;
  }
}

export default async function setup({ provide }: TestProject) {
  const [postgres, rabbitmq] = await Promise.all([
    new PostgreSqlContainer(POSTGRES_IMAGE).start(),
    new RabbitMQContainer(RABBITMQ_IMAGE).start(),
  ]);
  provide('postgresUrl', postgres.getConnectionUri());
  provide('rabbitmqUrl', rabbitmq.getAmqpUrl().replace('amqp://', 'amqp://guest:guest@'));
  provide('rabbitmqContainerId', rabbitmq.getId());
  return async () => {
    await Promise.all([postgres.stop(), rabbitmq.stop()]);
  };
}
