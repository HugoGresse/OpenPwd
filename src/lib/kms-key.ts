/** A Cloud KMS key resource name. The same rule is a check constraint on `entries.kms_key_name`. */
export const KMS_KEY_NAME_PATTERN =
	/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/[\w-]+\/cryptoKeys\/[\w-]+$/;

/** The Google Cloud project a key belongs to: whoever runs it decides who may use the key. */
export const projectOfKey = (keyName: string): string => keyName.split('/')[1] ?? '';
