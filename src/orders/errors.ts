export class OrderNotFoundError extends Error {
  constructor(orderId: string) {
    super(`Order ${orderId} not found`);
    this.name = 'OrderNotFoundError';
  }
}

export class OrderNotOpenError extends Error {
  constructor(orderId: string) {
    super(`Order ${orderId} is no longer open`);
    this.name = 'OrderNotOpenError';
  }
}

export class OrderOwnershipError extends Error {
  constructor(orderId: string) {
    super(`Order ${orderId} belongs to another account`);
    this.name = 'OrderOwnershipError';
  }
}
