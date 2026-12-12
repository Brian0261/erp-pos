package com.erppos.backend.erp.security.infrastructure.config;

import java.net.InetAddress;

/** Bloque CIDR (o IP unica) explicito de proxies de confianza. NO es una expresion regular. */
public record CidrBlock(byte[] network, int prefixLength) {

    public static CidrBlock parse(String text) {
        if (text == null || text.isBlank()) {
            throw new IllegalStateException("Invalid authentication configuration: empty trusted proxy entry");
        }
        String[] parts = text.trim().split("/", -1);
        if (parts.length > 2) {
            throw new IllegalStateException("Invalid authentication configuration: trusted proxy entry is not an IP or CIDR");
        }
        InetAddress address = IpLiteral.parse(parts[0]).orElseThrow(() ->
                new IllegalStateException("Invalid authentication configuration: trusted proxy entry is not an IP literal"));
        byte[] bytes = address.getAddress();
        int max = bytes.length * 8;
        int prefix = max;
        if (parts.length == 2) {
            if (!parts[1].matches("\\d{1,3}")) {
                throw new IllegalStateException("Invalid authentication configuration: trusted proxy prefix is not numeric");
            }
            prefix = Integer.parseInt(parts[1]);
            if (prefix < 0 || prefix > max) {
                throw new IllegalStateException("Invalid authentication configuration: trusted proxy prefix out of range");
            }
        }
        if (prefix == 0) {
            throw new IllegalStateException("Invalid authentication configuration: a /0 trusted proxy range is not allowed");
        }
        return new CidrBlock(mask(bytes, prefix), prefix);
    }

    public boolean contains(InetAddress candidate) {
        byte[] bytes = candidate.getAddress();
        if (bytes.length != network.length) {
            return false;
        }
        byte[] masked = mask(bytes, prefixLength);
        for (int i = 0; i < masked.length; i++) {
            if (masked[i] != network[i]) {
                return false;
            }
        }
        return true;
    }

    private static byte[] mask(byte[] bytes, int prefix) {
        byte[] out = bytes.clone();
        for (int i = 0; i < out.length; i++) {
            int bitsInByte = Math.max(0, Math.min(8, prefix - i * 8));
            int m = bitsInByte == 0 ? 0 : (0xFF << (8 - bitsInByte)) & 0xFF;
            out[i] = (byte) (out[i] & m);
        }
        return out;
    }
}
