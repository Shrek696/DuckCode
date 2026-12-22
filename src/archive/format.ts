/** The parts of the ZIP format that reading and writing share. */

export const LOCAL_HEADER = 0x04034b50;
export const CENTRAL_HEADER = 0x02014b50;
export const DIRECTORY_SIGNATURE = 0x05054b50;
export const DIRECTORY_END = 0x06054b50;
export const ZIP64_END = 0x06064b50;
export const ZIP64_LOCATOR = 0x07064b50;

/** Bits of the general purpose flags. */
export const FLAG_ENCRYPTED = 1;
export const FLAG_UTF8 = 1 << 11;
export const FLAG_MASKED = 1 << 13;

export const STORED = 0;
export const DEFLATED = 8;
/** Not a compression method: WinZip's way to say "AES". */
export const AES = 99;

/** File types in the upper half of the external attributes, as in Unix. */
export const TYPE_MASK = 0o170000;
export const TYPE_FILE = 0o100000;
export const TYPE_DIR = 0o040000;
export const TYPE_LINK = 0o120000;
export const DOS_DIR = 0x10;
