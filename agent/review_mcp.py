"""Draft-only proposals collected by the review agent's MCP session."""
from typing import Literal

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations

mcp = FastMCP('ontology-review')
proposals = []
preview = ToolAnnotations(readOnlyHint=True, destructiveHint=False)


def add(section, operation, identifier, changes=None):
    if len(proposals) >= 12:
        raise ValueError('单次最多提出 12 项修改')
    item = {'section': section, 'operation': operation, 'identifier': identifier, 'changes': changes or {}}
    if item not in proposals:
        proposals.append(item)
    return {'proposal': item, 'message': '已放入待确认清单'}


@mcp.tool(annotations=preview)
def edit_entity(operation: Literal['add', 'update', 'delete'], identifier: str, changes: dict | None = None) -> dict:
    """提议新增、修改或删除实体类型。identifier 是新增英文 code 或现有实体 id。新增提供 name、primaryKey、properties，修改只填变更字段，properties 为完整数组。删除前列出并确认受影响关系。"""
    return add('entities', operation, identifier, changes)


@mcp.tool(annotations=preview)
def edit_relation(operation: Literal['add', 'update', 'delete'], identifier: str, changes: dict | None = None) -> dict:
    """提议新增、修改或删除关系类型。identifier 是新增英文 code 或现有关系 id。字段 name、sourceId、targetId、cardinality、properties；端点引用实体 id。"""
    return add('relations', operation, identifier, changes)


@mcp.tool(annotations=preview)
def edit_term(operation: Literal['add', 'update', 'delete'], identifier: str, changes: dict | None = None) -> dict:
    """提议新增、修改或删除词典条目。identifier 是术语原文。新增同义词 kind=alias、近义词 kind=related、歧义词 kind=ambiguous；提供 targets 数组、context 业务说明。"""
    return add('terms', operation, identifier, changes)


@mcp.tool(annotations=preview)
def edit_rule(operation: Literal['add', 'update', 'delete'], identifier: str, changes: dict | None = None,
              rule_type: Literal['business', 'card'] = 'business') -> dict:
    """提议新增、修改或删除业务规则。business 规则用 name、scope、condition、outcome、sourceChunkIds；card 为现有卡种样本，用真实条款 id，支持年费、减免字段，新增须给 anchor 和 chunkId。金额与条件需要明确依据。"""
    return add('cards' if rule_type == 'card' else 'rules', operation, identifier, changes)


@mcp.tool(annotations=preview)
def review_action(action: Literal['check', 'adopt_issue', 'ignore_issue', 'submit', 'approve', 'return'],
                  issue_id: str = '', reviewer: str = '', note: str = '') -> dict:
    """提议运行质检、采纳/忽略质检项、提交专家复检，或提交专家批准/退回。采纳或忽略要填问题 id，批准和退回须用户明确给出审核人和意见。"""
    return add('workflow', action, issue_id, {'reviewer': reviewer, 'note': note})


@mcp.tool(annotations=preview)
def collect_proposals() -> dict:
    """Return the current MCP session's staged proposals."""
    return {'proposals': proposals}


if __name__ == '__main__':
    mcp.run(transport='stdio')
