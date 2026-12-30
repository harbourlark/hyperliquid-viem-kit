import {
  RestClient,
  type HyperliquidSigner,
  type RestClientNetworkOptions,
  type RestClientOptions,
  type TypedDataDomain,
  type TypedDataTypes,
  type UserRoleResponse,
} from '@siebly/hyperliquid-api';
import {
  isAddress,
  isAddressEqual,
  recoverTypedDataAddress,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type LocalAccount,
  type Transport,
  type WalletClient,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

export type ViemWalletClientWithAccount = WalletClient<Transport, Chain | undefined, Account>;

export type ViemSignerInput =
  | LocalAccount
  | ViemWalletClientWithAccount
  | {
      walletClient: WalletClient;
      account: Account;
    };

export interface ViemSignerVerificationOptions {
  /** EIP-712 chain ID for the Exchange probe domain (default 1337). */
  chainId?: number;
  /** Hyperliquid agent source tag ('a' for mainnet, 'b' for testnet; default 'a'). */
  source?: 'a' | 'b';
}

export interface ViemSignerVerificationResult {
  valid: boolean;
  expectedAddress: Address;
  recoveredAddress: Address;
  signature: Hex;
  chainId: number;
}

function isLocalAccount(input: ViemSignerInput): input is LocalAccount {
  return (
    typeof input === 'object' &&
    input !== null &&
    'address' in input &&
    'signTypedData' in input &&
    typeof input.signTypedData === 'function' &&
    !('walletClient' in input) &&
    !('transport' in input)
  );
}

function isWalletClientPair(
  input: ViemSignerInput,
): input is { walletClient: WalletClient; account: Account } {
  return typeof input === 'object' && input !== null && 'walletClient' in input && 'account' in input;
}

function resolvePrimaryType(types: TypedDataTypes): string {
  const names = Object.keys(types).filter((name) => name !== 'EIP712Domain');
  if (names.length === 0) {
    throw new Error('TypedDataTypes must declare at least one primary type');
  }
  if (names.length === 1) {
    return names[0]!;
  }

  const referenced = new Set<string>();
  for (const fields of Object.values(types)) {
    for (const field of fields) {
      const baseType = field.type.replace(/\[\d*\]$/u, '');
      if (names.includes(baseType)) {
        referenced.add(baseType);
      }
    }
  }

  const roots = names.filter((name) => !referenced.has(name));
  return roots[0] ?? names[0]!;
}

function normaliseDomain(domain: TypedDataDomain): {
  chainId: number;
  name: string;
  verifyingContract: Address;
  version: string;
} {
  const chainId =
    typeof domain.chainId === 'bigint'
      ? Number(domain.chainId)
      : typeof domain.chainId === 'string'
        ? Number.parseInt(domain.chainId, domain.chainId.startsWith('0x') ? 16 : 10)
        : domain.chainId;

  if (!Number.isFinite(chainId)) {
    throw new Error(`Invalid EIP-712 chainId: ${String(domain.chainId)}`);
  }
  if (!isAddress(domain.verifyingContract)) {
    throw new Error(`Invalid EIP-712 verifyingContract address: ${domain.verifyingContract}`);
  }

  return {
    chainId,
    name: domain.name,
    verifyingContract: domain.verifyingContract,
    version: domain.version,
  };
}

/**
 * Adapts a viem LocalAccount or WalletClient to the HyperliquidSigner interface
 * expected by @siebly/hyperliquid-api RestClient.
 */
export function createViemSigner(input: ViemSignerInput): HyperliquidSigner & { address: Address } {
  if (isLocalAccount(input)) {
    const account = input;
    return {
      address: account.address,
      getAddress: () => account.address,
      signTypedData: async (
        domain: TypedDataDomain,
        types: TypedDataTypes,
        value: Record<string, unknown>,
      ): Promise<Hex> => {
        const primaryType = resolvePrimaryType(types);
        return account.signTypedData({
          domain: normaliseDomain(domain),
          types,
          primaryType,
          message: value,
        });
      },
    };
  }

  const walletClient = isWalletClientPair(input) ? input.walletClient : input;
  const account = isWalletClientPair(input) ? input.account : input.account;

  return {
    address: account.address,
    getAddress: () => account.address,
    signTypedData: async (
      domain: TypedDataDomain,
      types: TypedDataTypes,
      value: Record<string, unknown>,
    ): Promise<Hex> => {
      const primaryType = resolvePrimaryType(types);
      return walletClient.signTypedData({
        account,
        domain: normaliseDomain(domain),
        types,
        primaryType,
        message: value,
      });
    },
  };
}

/**
 * Verifies a viem LocalAccount or WalletClient locally against Hyperliquid's
 * EIP-712 Exchange/Agent typed-data format without sending any network request.
 */
export async function verifyViemEip712Signer(
  input: ViemSignerInput,
  options: ViemSignerVerificationOptions = {},
): Promise<ViemSignerVerificationResult> {
  const chainId = options.chainId ?? 1337;
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new Error(`Invalid EIP-712 chainId: ${String(chainId)}`);
  }
  const source = options.source ?? 'a';
  const signer = createViemSigner(input);

  const domain = {
    name: 'Exchange',
    version: '1',
    chainId,
    verifyingContract: '0x0000000000000000000000000000000000000000' as Address,
  };
  const types = {
    Agent: [
      { name: 'source', type: 'string' },
      { name: 'connectionId', type: 'bytes32' },
    ],
  };
  const message = {
    source,
    connectionId: ('0x' + '11'.repeat(32)) as Hex,
  };

  const signature = (await signer.signTypedData(domain, types, message)) as Hex;
  const recoveredAddress = await recoverTypedDataAddress({
    domain,
    types,
    primaryType: 'Agent',
    message,
    signature,
  });

  return {
    valid: isAddressEqual(recoveredAddress, signer.address),
    expectedAddress: signer.address,
    recoveredAddress,
    signature,
    chainId,
  };
}

export type HyperliquidViemClientOptions = Omit<RestClientOptions, 'signer' | 'privateKey'>;

class ViemHyperliquidRestClient extends RestClient {
  constructor(
    options: RestClientOptions,
    networkOptions: RestClientNetworkOptions | undefined,
    signerAddress: Address,
  ) {
    super(options, networkOptions);
    if (options.accountAddress) return;

    const resolver = this.accountResolver;
    const resolveOriginalAddress = resolver.resolveAccountAddress.bind(resolver);
    let rolePromise: Promise<UserRoleResponse> | undefined;

    const resolveSignerAccount = async () => {
      if (!rolePromise) {
        rolePromise = this.getUserRole({ user: signerAddress }).catch((error: unknown) => {
          rolePromise = undefined;
          throw error;
        });
      }
      const current = rolePromise;
      const role = await current;
      const signer = await resolveOriginalAddress(signerAddress);
      if (role.role === 'missing') {
        // Preserve previews for fresh wallets, and check again if the wallet is later approved.
        if (rolePromise === current) rolePromise = undefined;
        return { accountAddress: signer, signerAddress: signer };
      }
      const accountAddress =
        role.role === 'agent'
          ? await resolveOriginalAddress(role.data.user)
          : role.role === 'subAccount'
            ? await resolveOriginalAddress(role.data.master)
            : signer;
      return { accountAddress, role, signerAddress: signer };
    };

    resolver.resolveSignerAccount = resolveSignerAccount;
    resolver.resolveAccountAddress = async (requestedUser?: string) => {
      if (requestedUser !== undefined || options.vaultAddress) {
        return resolveOriginalAddress(requestedUser);
      }
      return (await resolveSignerAccount()).accountAddress;
    };
  }
}

/**
 * Creates a @siebly/hyperliquid-api RestClient backed by a viem LocalAccount or WalletClient.
 * Without accountAddress, resolves an approved API wallet to its master account.
 */
export function createHyperliquidClientFromViem(
  input: ViemSignerInput,
  options: HyperliquidViemClientOptions = {},
  networkOptions?: RestClientNetworkOptions,
): RestClient {
  const signer = createViemSigner(input);
  return new ViemHyperliquidRestClient(
    {
      ...options,
      signer,
    },
    networkOptions,
    signer.address,
  );
}

/**
 * Generates a fresh dedicated viem LocalAccount suitable for use as a
 * Hyperliquid API/agent wallet (never reuse a main hot wallet private key).
 */
export function createEphemeralAgentAccount(): {
  account: LocalAccount;
  privateKey: Hex;
} {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  return { account, privateKey };
}
