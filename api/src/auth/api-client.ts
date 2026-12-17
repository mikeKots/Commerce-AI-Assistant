// Who a request is authenticated as: an integration, not a person.
export interface ApiClient {
  id: string; // api_keys.id
  name: string; // api_keys.name, e.g. 'magento-adapter'
}

// Tell @nestjs/authentication our user type once.
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: ApiClient;
  }
}
